-- An earlier on-demand idea expires once its arrive-by date has passed, and the Suggest
-- button's estimate counts a short run's top-up (T120). Expand-only (E7): a setting's value
-- and save_ideas redefined with the same signature, so create or replace keeps its grants.
-- Rolling the code back leaves the new save_ideas, which the old code works with.

update concierge.app_settings set value = '50' where key = 'idea_run_estimate_cents' and value = '40';
update concierge.app_settings
set description = 'The rough cost of one idea run, in cents, shown in the money notice beside the Suggest ideas button. A short run''s top-up (T119) included.'
where key = 'idea_run_estimate_cents';

-- ─── save_ideas: a new on-demand run also drops expired earlier ideas ──────────
-- From 20261208100000_idea_topup.sql; only the lines marked New differ. An idea with no
-- arrive-by (the person has no occasion) never expires: it stays until bought, rejected or
-- found again, as before.
create or replace function concierge.save_ideas(p_run_id uuid, p_ideas jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run concierge.idea_runs;
  v_count int;
  v_new uuid[];
  v_top int;
begin
  select * into v_run from concierge.idea_runs where id = p_run_id;
  if not found then
    return 0;
  end if;

  perform pg_advisory_xact_lock(hashtext(v_run.person_id::text));

  perform 1 from public.people p
   where p.id = v_run.person_id and p.user_id = v_run.user_id and p.deleted_at is null;
  if not found then
    return 0;
  end if;
  -- -1 when the round ended while the run was under way, so nothing is saved or sent for it.
  if v_run.round_id is not null then
    perform 1 from concierge.gift_rounds r
     where r.id = v_run.round_id and r.closed_at is null and r.status <> 'skipped'
       for update;
    if not found then
      return -1;
    end if;
  end if;
  -- Only ideas that aren't rejected count.
  if v_run.round_id is not null
     and exists (select 1 from concierge.gift_ideas i where i.round_id = v_run.round_id and i.status <> 'rejected') then
    return 0;
  end if;

  -- An old-shape idea's goods come from Zinc's wallet fee; never a silent $0.
  if exists (select 1 from jsonb_array_elements(p_ideas) e where not e ? 'goods_cents')
     and concierge.setting_int('zinc_order_fee_cents') is null then
    raise exception 'save_ideas: missing setting zinc_order_fee_cents';
  end if;

  if v_run.round_id is null then
    with gone as (
      select x.retailer, x.product_id from concierge.excluded_offers(v_run.person_id, null) x
    )
    delete from concierge.gift_ideas i
     where i.person_id = v_run.person_id and i.user_id = v_run.user_id and i.round_id is null
       and (i.status <> 'proposed'
            -- Only AI ideas are kept: anything else on demand (none today) has no product to match.
            or i.source <> 'generated'
            -- New: one whose arrive-by has passed in every time zone (UTC's yesterday can still
            -- be today somewhere). The reads hide it from the buyer's own day (T120).
            or i.arrive_by < (now() at time zone 'utc')::date - 1
            or exists (select 1 from gone x
                        where x.product_id is not null
                          and lower(x.product_id) = lower(i.retailer_product_id)
                          and concierge.store_key(x.retailer) = concierge.store_key(i.retailer))
            or exists (select 1 from jsonb_populate_recordset(null::concierge.gift_ideas, p_ideas) r
                        where r.retailer_product_id is not null
                          and lower(r.retailer_product_id) = lower(i.retailer_product_id)
                          and concierge.store_key(r.retailer) = concierge.store_key(i.retailer)));
  end if;

  with saved as (
    insert into concierge.gift_ideas (
      user_id, person_id, round_id, source, list_item_id, image_url, status, title, retailer, product_url,
      retailer_product_id, offer_id, seller_name, first_party, price_cents, est_shipping_cents, est_tax_cents,
      est_total_cents, handling_days_max, delivery_days_min, delivery_days_max, arrive_by, reason, over_budget, rank,
      goods_cents)
    select
      v_run.user_id, v_run.person_id, v_run.round_id,
      coalesce(r.source, 'generated'), r.list_item_id, r.image_url,
      'proposed', r.title, r.retailer, r.product_url,
      r.retailer_product_id, r.offer_id, r.seller_name, r.first_party, r.price_cents,
      coalesce(r.est_shipping_cents, 0), coalesce(r.est_tax_cents, 0), r.est_total_cents,
      r.handling_days_max, r.delivery_days_min, r.delivery_days_max, r.arrive_by, r.reason,
      coalesce(r.over_budget, false), r.rank,
      -- Price, shipping and tax without any fee. A caller that sends none (the app before
      -- card payments) saved a wallet total, which includes Zinc's fee.
      coalesce(r.goods_cents, greatest(0, r.est_total_cents - concierge.setting_int('zinc_order_fee_cents')))
    from jsonb_populate_recordset(null::concierge.gift_ideas, p_ideas) r
    returning id, rank
  )
  select array_agg(id), count(*), coalesce(max(rank), 0) into v_new, v_count, v_top from saved;

  -- The earlier on-demand ideas follow the new ones, in their old order.
  if v_run.round_id is null then
    update concierge.gift_ideas i
       set rank = v_top + o.n
      from (select e.id, row_number() over (order by e.rank, e.created_at, e.id) as n
              from concierge.gift_ideas e
             where e.person_id = v_run.person_id and e.user_id = v_run.user_id and e.round_id is null
               and e.id <> all (coalesce(v_new, '{}'))) o
     where i.id = o.id;
  end if;
  return v_count;
end;
$$;
