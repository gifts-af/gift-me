-- A short idea run tops up, idea lookups retry Zinc's 429, and on-demand ideas are kept (T119).
-- Expand-only (E7): four settings and save_ideas redefined with the same signature, so
-- create or replace keeps its grants. Off switches: idea_topup_rounds_max 0 (no top-up) and
-- idea_zinc_429_retries 0 (no retry). Keeping earlier ideas has no switch; Vercel's rollback
-- doesn't undo it, but the old code works on it (it only saves fewer ideas per run).

insert into concierge.app_settings (key, value, description) values
  ('idea_topup_rounds_max', '1', 'How many extra brainstorms a run may make when it kept fewer than idea_keep_min ideas. 0 turns the top-up off.'),
  ('idea_topup_min_ms', '90000', 'A top-up starts only with at least this long left before the run must rank and fetch photos, in milliseconds: room for a brainstorm and its two lookups at idea_ai_timeout_ms and idea_zinc_timeout_ms.'),
  ('idea_zinc_429_retries', '2', 'How many times an idea lookup Zinc refused with 429 (too many requests) is tried again. 0 turns the retry off.'),
  ('idea_zinc_429_wait_ms', '1000', 'The wait before the first retry of a 429 idea lookup, in milliseconds; it doubles for each retry after.')
on conflict (key) do nothing;

update concierge.app_settings
set description = 'Fewer ideas than this after a run''s brainstorm brings a top-up (idea_topup_rounds_max); fewer after that is logged as a shortfall.'
where key = 'idea_keep_min';

-- ─── save_ideas: a new on-demand run adds to the person's ideas ─────────────────
-- From 20261130120000_card_payments.sql; only the lines marked New differ. A round's ideas
-- are saved exactly as before. On demand, the earlier ideas stay after the new ones, except
-- one no longer on offer (not 'proposed'), one that isn't an AI idea, one whose product was since bought or rejected
-- (excluded_offers, as the run itself excludes them), and one the new run found again: its
-- new copy, with today's price, replaces it. Products match by store (store_key) and id,
-- case-blind, as product_given compares them.
create or replace function concierge.save_ideas(p_run_id uuid, p_ideas jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run concierge.idea_runs;
  v_count int;
  v_new uuid[]; -- New.
  v_top int; -- New.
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
    with gone as ( -- New: read once, not per row.
      select x.retailer, x.product_id from concierge.excluded_offers(v_run.person_id, null) x
    )
    delete from concierge.gift_ideas i
     where i.person_id = v_run.person_id and i.user_id = v_run.user_id and i.round_id is null
       and (i.status <> 'proposed' -- New: from here to the end of the statement.
            -- Only AI ideas are kept: anything else on demand (none today) has no product to match.
            or i.source <> 'generated'
            or exists (select 1 from gone x
                        where x.product_id is not null
                          and lower(x.product_id) = lower(i.retailer_product_id)
                          and concierge.store_key(x.retailer) = concierge.store_key(i.retailer))
            or exists (select 1 from jsonb_populate_recordset(null::concierge.gift_ideas, p_ideas) r
                        where r.retailer_product_id is not null
                          and lower(r.retailer_product_id) = lower(i.retailer_product_id)
                          and concierge.store_key(r.retailer) = concierge.store_key(i.retailer)));
  end if;

  with saved as ( -- New: the insert's ids, so the earlier ideas can be ranked after it.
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
  select array_agg(id), count(*), coalesce(max(rank), 0) into v_new, v_count, v_top from saved; -- New.

  -- New: the earlier on-demand ideas follow the new ones, in their old order.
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
