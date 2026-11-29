-- Buying from a list (T104), review fixes. Expand-only (E7): a column, a new counting
-- function, a grant, and buy_list_gift and show_list_buy_check changed to read the link.
--
-- 1. A gift's link is saved on its price check (list_buy_checks.product_url). A store Zinc
--    can only check has no product id, so its link is the only way to tell that the list
--    owner pointed the gift at something else between Buy and Buy now. buy_list_gift
--    compares product ids when both checks priced the gift live, and the links otherwise,
--    so a gift priced live at Buy and from the list at Buy now isn't wrongly "changed".
-- 2. count_list_buy_lookup counts a second paid Zinc call within one check (a store's
--    details refused, then the store check) against the same daily limits, before it's
--    made.
-- 3. occasion_budget_cents is granted to the server, so the Buy page's budget line for an
--    occasion with no round yet reads the one rule round_candidates and buy_list_gift use.
--
-- show_list_buy_check gains p_product_url, defaulting to null. The app merged before this
-- migration calls it with the five named arguments; PostgREST matches by name, so that call
-- keeps working on the new form, saving no link. That older app's buy of a check-only gift is
-- then refused as "changed" (no link saved to compare), which is safe, and list buying is off
-- (list_buy_enabled 0) until the app that sends the link ships with this migration. The old
-- five-argument form is dropped rather than left beside it, where the same call would be ambiguous.

alter table concierge.list_buy_checks add column product_url text;
comment on column concierge.list_buy_checks.product_url is
  'The gift''s link when the Buy page showed it. Set once, with shown_max_cents.';

-- ─── show_list_buy_check: with the link ──────────────────────────────────────
drop function concierge.show_list_buy_check(uuid, uuid, integer, text, text);
create function concierge.show_list_buy_check(p_user_id uuid, p_check_id uuid, p_shown_max_cents integer,
                                              p_retailer text, p_retailer_product_id text,
                                              p_product_url text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c concierge.list_buy_checks;
  v_minutes integer := concierge.setting_int('list_buy_check_minutes');
begin
  if v_minutes is null then
    raise exception 'list_buy_check_minutes is missing' using errcode = '22023';
  end if;
  select * into c from concierge.list_buy_checks where id = p_check_id for update;
  if not found or c.user_id is distinct from p_user_id or c.used_at is not null
     or c.created_at < now() - make_interval(mins => v_minutes)
     or p_shown_max_cents is null or p_shown_max_cents <= 0 then
    raise exception 'show_list_buy_check: check' using errcode = 'P0001';
  end if;
  if c.shown_max_cents is null then
    update concierge.list_buy_checks
       set shown_max_cents = p_shown_max_cents, retailer = p_retailer, retailer_product_id = p_retailer_product_id,
           product_url = p_product_url -- New.
     where id = c.id;
  elsif c.shown_max_cents <> p_shown_max_cents or c.retailer is distinct from p_retailer
        or c.retailer_product_id is distinct from p_retailer_product_id
        or c.product_url is distinct from p_product_url then -- New.
    raise exception 'show_list_buy_check: check' using errcode = 'P0001';
  end if;
end;
$$;
revoke all on function concierge.show_list_buy_check(uuid, uuid, integer, text, text, text) from public, anon, authenticated;
grant execute on function concierge.show_list_buy_check(uuid, uuid, integer, text, text, text) to service_role;

-- ─── count_list_buy_lookup: a second paid call within one check ───────────────
-- Null when there's room (the lookup is counted on the check), else 'user_limit' or
-- 'total_limit' with nothing counted. Only this buyer's check from the last day.
create function concierge.count_list_buy_lookup(p_user_id uuid, p_check_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text;
begin
  perform 1 from concierge.list_buy_checks
   where id = p_check_id and user_id = p_user_id and created_at >= now() - interval '1 day';
  if not found then
    raise exception 'count_list_buy_lookup: check' using errcode = 'P0001';
  end if;
  v_reason := concierge.list_buy_lookup_refusal(p_user_id);
  if v_reason is not null then
    return v_reason;
  end if;
  update concierge.list_buy_checks set lookups = lookups + 1 where id = p_check_id;
  return null;
end;
$$;
revoke all on function concierge.count_list_buy_lookup(uuid, uuid) from public, anon, authenticated;
grant execute on function concierge.count_list_buy_lookup(uuid, uuid) to service_role;

-- ─── occasion_budget_cents: readable by the server ────────────────────────────
grant execute on function concierge.occasion_budget_cents(uuid) to service_role;

-- ─── buy_list_gift ───────────────────────────────────────────────────────────
-- As 20261202130000_list_buy.sql; only the lines marked New differ.
create or replace function concierge.buy_list_gift(p_user_id uuid, p_person_id uuid, p_occasion_id uuid, p_list_item_id uuid,
                                        p_check_id uuid, p_round jsonb, p_idea jsonb, p_order jsonb, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c concierge.list_buy_checks;
  v_minutes integer := concierge.setting_int('list_buy_check_minutes');
  v_lock_minutes integer := concierge.setting_int('round_lock_minutes');
  -- The engine's UTC day, as approve_round reads it. p_now only times the lease, as
  -- claim_round_now takes it.
  v_today date := (now() at time zone 'utc')::date;
  o concierge.occasions;
  v_date date := (p_round ->> 'occasion_date')::date;
  v_year integer := (p_round ->> 'occasion_year')::integer;
  v_ship_by date := (p_round ->> 'ship_by_deadline')::date;
  v_start date := (p_round ->> 'start_date')::date;
  r concierge.gift_rounds;
  a concierge.accounts;
  v_lock timestamptz;
  q concierge.gift_ideas := jsonb_populate_record(null::concierge.gift_ideas, p_idea);
  v_idea concierge.gift_ideas;
  v_order concierge.orders;
  v_kind_ok boolean;
  v_code text;
begin
  if concierge.setting_int('list_buy_enabled') is distinct from 1 then
    raise exception 'buy_list_gift: off' using errcode = 'P0001';
  end if;
  if v_minutes is null or v_lock_minutes is null then
    raise exception 'list_buy_check_minutes or round_lock_minutes is missing' using errcode = '22023';
  end if;

  -- The check Buy now just used (use_list_buy_check), for this buyer and gift, not yet
  -- bought with or reissued. M and the product come from it, never from the app.
  select * into c from concierge.list_buy_checks where id = p_check_id for update;
  if not found or c.user_id is distinct from p_user_id or c.list_item_id is distinct from p_list_item_id
     or c.used_at is null or c.used_at < now() - make_interval(mins => v_minutes) or c.shown_max_cents is null
     or c.bought_at is not null or c.reissued_at is not null then
    raise exception 'buy_list_gift: check' using errcode = 'P0001';
  end if;
  -- Today's quote must be for the product the Buy page showed: the same store, and the
  -- same product id when both were priced live, else the same link (New).
  if q.retailer is distinct from c.retailer
     or (q.retailer_product_id is not null and c.retailer_product_id is not null
         and q.retailer_product_id is distinct from c.retailer_product_id)
     or ((q.retailer_product_id is null or c.retailer_product_id is null)
         and q.product_url is distinct from c.product_url) then
    raise exception 'buy_list_gift: changed' using errcode = 'P0001';
  end if;

  -- The buyer's own person and one of that person's occasions, switched on.
  perform 1 from public.people p where p.id = p_person_id and p.user_id = p_user_id and p.deleted_at is null;
  if not found then
    raise exception 'buy_list_gift: not_yours' using errcode = 'P0001';
  end if;
  select * into o from concierge.occasions
   where id = p_occasion_id and person_id = p_person_id and user_id = p_user_id and enabled and deleted_at is null;
  if not found then
    raise exception 'buy_list_gift: not_yours' using errcode = 'P0001';
  end if;
  -- The gift is on the list the person is linked to now, through the lists product (T19).
  if not lists.item_shared(p_list_item_id, p_person_id) then
    raise exception 'buy_list_gift: not_shared' using errcode = 'P0001';
  end if;

  v_kind_ok := case o.kind
    when 'christmas' then extract(month from v_date) = 12 and extract(day from v_date) = 25
    when 'valentines_day' then extract(month from v_date) = 2 and extract(day from v_date) = 14
    when 'mothers_day' then extract(month from v_date) = 5 and extract(isodow from v_date) = 7
                            and extract(day from v_date) between 8 and 14
    when 'fathers_day' then extract(month from v_date) = 6 and extract(isodow from v_date) = 7
                            and extract(day from v_date) between 15 and 21
    -- A Feb 29 date falls on Feb 28 in other years.
    else extract(month from v_date) = o.month
         and (extract(day from v_date) = o.day
              or (o.month = 2 and o.day = 29 and extract(day from v_date) = 28
                  and extract(day from (make_date(v_year, 3, 1) - 1)) = 28))
  end;
  -- The round's dates, checked for cheap facts only; the schedule math is planRoundStart's.
  -- The date is this occasion's, within the next year; the ship-by day is after today and
  -- before the occasion; the start is on or before the ship-by day.
  if v_date is null or v_year is null or v_ship_by is null or v_start is null
     or v_year <> extract(year from v_date)
     or v_date > (v_today + interval '1 year')::date
     or not v_ship_by > v_today or not v_ship_by < v_date or not v_start <= v_ship_by
     or not v_kind_ok then
    raise exception 'buy_list_gift: bad_dates' using errcode = 'P0001';
  end if;

  -- This year's round: the tick's if it made one (even in this same second), else a new
  -- one with the budget the tick would give it. A round made here is rolled back with any refusal.
  insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline,
                                     budget_cents, late, status, next_action_at)
  values (p_user_id, p_person_id, p_occasion_id, v_year, v_date, v_ship_by,
          concierge.occasion_budget_cents(p_occasion_id),
          coalesce((p_round ->> 'late')::boolean, false), 'scheduled', v_start::timestamp at time zone 'utc')
  on conflict (person_id, occasion_id, occasion_year) do nothing;
  select * into r from concierge.gift_rounds
   where person_id = p_person_id and occasion_id = p_occasion_id and occasion_year = v_year
     for update;
  select * into a from concierge.accounts where user_id = p_user_id for update;

  if r.status in ('delivered', 'complete') then
    raise exception 'buy_list_gift: arrived' using errcode = 'P0001';
  end if;
  if r.status = 'skipped' or r.closed_at is not null then
    raise exception 'buy_list_gift: closed' using errcode = 'P0001';
  end if;
  -- An idea search may be under way.
  if r.status = 'generating' then
    raise exception 'buy_list_gift: generating' using errcode = 'P0001';
  end if;
  -- Someone holds its lease (an idea run, the tick, another tab), or a gift is held,
  -- being placed or unconfirmed: placing would carry the new gift along, or it would
  -- wait on the hold.
  if (r.locked_until is not null and r.locked_until >= p_now)
     or exists (select 1 from concierge.orders
                 where round_id = r.id and status in ('held', 'placing', 'unconfirmed')) then
    raise exception 'buy_list_gift: busy' using errcode = 'P0001';
  end if;
  -- Card buyers only, and a round never mixes how it's paid.
  if a.funding_mode is distinct from 'connect'
     or exists (select 1 from concierge.orders
                 where round_id = r.id and funding_mode <> 'connect' and concierge.order_is_given(status, resolved)) then
    raise exception 'buy_list_gift: wallet' using errcode = 'P0001';
  end if;
  if v_today >= r.ship_by_deadline then
    raise exception 'buy_list_gift: past_ship_by' using errcode = 'P0001';
  end if;

  -- The lease, as claim_round_now takes it.
  v_lock := p_now + make_interval(mins => v_lock_minutes);
  update concierge.gift_rounds set locked_until = v_lock, attempts = attempts + 1 where id = r.id;

  -- Already on one of this buyer's live orders, in any round (order_is_given, as the
  -- approval counts it): a second tap after the first was placed.
  if exists (select 1 from concierge.gift_ideas i
               join concierge.orders o2 on o2.idea_id = i.id
              where i.user_id = p_user_id and i.list_item_id = p_list_item_id
                and concierge.order_is_given(o2.status, o2.resolved)) then
    raise exception 'buy_list_gift: already_bought' using errcode = 'P0001';
  end if;

  -- The round's own idea for this gift (one per round), re-priced from today's quote,
  -- or a new one. A selected one was bought or is being fixed (T81's once rule).
  select * into v_idea from concierge.gift_ideas
   where round_id = r.id and list_item_id = p_list_item_id for update;
  if found then
    if v_idea.status = 'selected' then
      raise exception 'buy_list_gift: replaced' using errcode = 'P0001';
    end if;
    update concierge.gift_ideas
       set title = q.title, retailer = q.retailer, product_url = q.product_url, image_url = q.image_url,
           retailer_product_id = q.retailer_product_id, offer_id = q.offer_id, seller_name = q.seller_name,
           first_party = q.first_party, price_cents = q.price_cents,
           est_shipping_cents = coalesce(q.est_shipping_cents, 0), est_tax_cents = coalesce(q.est_tax_cents, 0),
           est_total_cents = q.est_total_cents, goods_cents = q.goods_cents,
           handling_days_max = q.handling_days_max, delivery_days_min = q.delivery_days_min,
           delivery_days_max = q.delivery_days_max, arrive_by = q.arrive_by,
           over_budget = coalesce(q.over_budget, false), status = 'proposed'
     where id = v_idea.id;
  else
    insert into concierge.gift_ideas (
      user_id, person_id, round_id, source, list_item_id, image_url, status, title, retailer, product_url,
      retailer_product_id, offer_id, seller_name, first_party, price_cents, est_shipping_cents, est_tax_cents,
      est_total_cents, handling_days_max, delivery_days_min, delivery_days_max, arrive_by, reason, over_budget, rank,
      goods_cents)
    values (
      p_user_id, p_person_id, r.id, 'list', p_list_item_id, q.image_url, 'proposed', q.title, q.retailer, q.product_url,
      q.retailer_product_id, q.offer_id, q.seller_name, q.first_party, q.price_cents, coalesce(q.est_shipping_cents, 0),
      coalesce(q.est_tax_cents, 0), q.est_total_cents, q.handling_days_max, q.delivery_days_min, q.delivery_days_max,
      q.arrive_by, q.reason, coalesce(q.over_budget, false),
      (select coalesce(max(i.rank), 0) + 1 from concierge.gift_ideas i where i.round_id = r.id),
      q.goods_cents)
    returning * into v_idea;
  end if;

  -- The approval's own refusals come back as this function's codes. The checks above
  -- already rule out its round, lease and deadline refusals; any other message is a bug
  -- and is raised as it is.
  begin
    select * into v_order
      from concierge.approve_round_orders(r.id, p_user_id, v_lock,
                                          jsonb_build_array(p_order || jsonb_build_object('idea_id', v_idea.id)), true);
  exception when sqlstate 'P0001' then
    v_code := case
      when sqlerrm in ('approve_round: claimed', 'approve_round: not_shared', 'approve_round: already_bought',
                       'approve_round: replaced', 'approve_round: fees_changed', 'approve_round: connect_off',
                       'approve_round: no_card')
        then substr(sqlerrm, length('approve_round: ') + 1)
      when sqlerrm = 'approve_round: address changed' then 'address_changed'
      when sqlerrm = 'approve_round: lease not held' then 'busy'
      when sqlerrm = 'approve_round: past the ship-by deadline' then 'past_ship_by'
      when sqlerrm like 'approve_round: round is %' then 'closed'
    end;
    if v_code is null then
      raise;
    end if;
    raise exception 'buy_list_gift: %', v_code using errcode = 'P0001';
  end;

  -- Never more than the Buy page showed.
  if v_order.max_charge_cents is null or v_order.max_charge_cents > c.shown_max_cents then
    raise exception 'buy_list_gift: price_changed' using errcode = 'P0001';
  end if;

  update concierge.list_buy_checks set bought_at = now() where id = c.id;
  return jsonb_build_object('round_id', r.id, 'lock', v_lock, 'order_id', v_order.id);
end;
$$;
