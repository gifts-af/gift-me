-- Buying a gift straight from someone's list (T104). A list purchase is a round purchase,
-- and a second gift for an occasion is just another order on that occasion's round,
-- marked list_buy.
--
-- How a buy runs:
--   1. Buy: take_list_buy_check counts one price lookup (list_buy_checks_per_day per
--      buyer, list_buy_checks_per_day_total across everyone, in 24 hours) and gives a
--      check id. The app looks the price up and saves what the page showed with
--      show_list_buy_check: "Most you'll pay" (M) and the product.
--   2. Buy now: use_list_buy_check marks the check used and counts Buy now's own lookup,
--      before the app makes it, so a replayed, foreign or stale id costs nothing. The app
--      looks the price up again and calls buy_list_gift with the check id.
--   3. buy_list_gift, one transaction: find this year's round for the occasion or create
--      it, take its lease, reuse or add the list idea, and order it through the inner
--      approval with list_buy. M and the product are read from the check row, never from
--      the app, and the order's card charge may not be above M. Any refusal rolls all of
--      it back, so a refused buy leaves no round behind.
--   4. The app places the order under the returned lease, as the round screen does.
-- When Buy now's figures don't fit under M (price_changed), reissue_list_buy_check gives
-- the page a fresh check id for the new figures without counting the lookup again.
--
-- A list_buy order has its own budget (the app caps it, T104), so approve_round takes
-- one beside the round's other gifts; the round screen's path (approve_round, unmarked)
-- still refuses a round that has a live order. Re-buying a failed list_buy gift is only
-- the same gift (replace_failed_order). Removing a failed gift that has company resolves
-- only it (drop_failed_order), and removing the only gift of a round a list buy made
-- hands the occasion back to its normal round.
--
-- Copied functions start from their latest definitions in 20261130120000_card_payments.sql
-- (approve_round's body, now approve_round_orders; replace_failed_order; fail_order_row)
-- and 20261130130000_drop_failed_order.sql (drop_failed_order). Only the lines marked
-- New differ. Same signatures, so create or replace keeps their grants. Expand-only (E7):
-- a column with a default, a table, settings and new functions. The off switch is
-- list_buy_enabled.

-- ─── orders.list_buy ──────────────────────────────────────────────────────────
alter table concierge.orders add column list_buy boolean not null default false;
comment on column concierge.orders.list_buy is
  'Bought straight from the person''s list (buy_list_gift): its cap is its own, outside the round''s budget, and it may sit beside the round''s other gifts.';
-- The round page reads orders column by column with the buyer's session.
grant select (list_buy) on concierge.orders to authenticated;

-- ─── list_buy_checks: one row per check id ────────────────────────────────────
-- Ids, figures and a time only (T42); deleted after 2 days by the call that counts.
create table concierge.list_buy_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  list_item_id uuid not null,
  created_at timestamptz not null default now(),
  lookups integer not null default 1 check (lookups >= 0),
  shown_max_cents integer check (shown_max_cents > 0),
  retailer text,
  retailer_product_id text,
  used_at timestamptz,
  bought_at timestamptz,
  reissued_at timestamptz
);
comment on table concierge.list_buy_checks is
  'Price checks for buying from a list: who, which list gift, how many Zinc lookups it counted, the most the buyer was shown they''d pay and for which product, and when Buy now used it. Server only; rows go after 2 days.';
comment on column concierge.list_buy_checks.lookups is
  'Zinc lookups this check counted toward the daily limits: 1 at Buy, 1 more at Buy now; 0 for a check reissued after a price change.';
comment on column concierge.list_buy_checks.bought_at is
  'When buy_list_gift bought with this check; a check buys once.';
comment on column concierge.list_buy_checks.reissued_at is
  'When reissue_list_buy_check replaced it after a price change; a check is reissued once.';
comment on column concierge.list_buy_checks.shown_max_cents is
  'The most the card can be charged, as the Buy page showed it (M). Set once.';
create index list_buy_checks_user_created_idx on concierge.list_buy_checks (user_id, created_at);
create index list_buy_checks_created_idx on concierge.list_buy_checks (created_at);
alter table concierge.list_buy_checks enable row level security;
revoke all on concierge.list_buy_checks from public, anon, authenticated;
grant select, insert, update, delete on concierge.list_buy_checks to service_role;

-- ─── settings ─────────────────────────────────────────────────────────────────
insert into concierge.app_settings (key, value, description) values
  ('list_buy_enabled', '0', 'Switch for buying straight from a list: 1 shows Buy on a linked list and takes list purchases, 0 hides Buy and refuses them. Gifts already bought carry on.'),
  ('list_buy_checks_per_day', '20', 'Most price lookups (Zinc, 1 cent each) one buyer can make for list purchases in 24 hours, Buy''s and Buy now''s together.'),
  ('list_buy_checks_per_day_total', '200', 'Most price lookups for list purchases across everyone in 24 hours.'),
  ('list_buy_check_minutes', '30', 'How long a list purchase''s price check stays usable for Buy now, in minutes.')
on conflict (key) do nothing;

-- ─── list_buy_lookup_refusal: may this buyer make one more lookup? ─────────────
-- Null when there's room, else 'user_limit' or 'total_limit'. Locks the buyer, then
-- everyone's total, always in that order, so lookups count one after the other and two
-- calls can't deadlock. Everyone's rows older than 2 days are deleted as it goes (T42).
-- The limits are read here, never passed in. A missing limit is an error (22023), never
-- no limit.
create function concierge.list_buy_lookup_refusal(p_user_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := concierge.setting_int('list_buy_checks_per_day');
  v_ceiling integer := concierge.setting_int('list_buy_checks_per_day_total');
begin
  if v_limit is null or v_ceiling is null then
    raise exception 'list_buy_checks_per_day or list_buy_checks_per_day_total is missing' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('concierge.list_buy_checks:' || p_user_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('concierge.list_buy_checks:total', 0));

  delete from concierge.list_buy_checks where created_at < now() - interval '2 days';

  if (select coalesce(sum(lookups), 0) from concierge.list_buy_checks
       where user_id = p_user_id and created_at >= now() - interval '1 day') >= v_limit then
    return 'user_limit';
  end if;
  if (select coalesce(sum(lookups), 0) from concierge.list_buy_checks
       where created_at >= now() - interval '1 day') >= v_ceiling then
    return 'total_limit';
  end if;
  return null;
end;
$$;

-- ─── take_list_buy_check: Buy's counted lookup ────────────────────────────────
-- {"ok": true, "check_id"} with the lookup counted, or {"ok": false, "reason"} with
-- nothing recorded.
create function concierge.take_list_buy_check(p_user_id uuid, p_list_item_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := concierge.list_buy_lookup_refusal(p_user_id);
  v_id uuid;
begin
  if v_reason is not null then
    return jsonb_build_object('ok', false, 'reason', v_reason);
  end if;
  insert into concierge.list_buy_checks (user_id, list_item_id) values (p_user_id, p_list_item_id)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'check_id', v_id);
end;
$$;

-- ─── show_list_buy_check: what the Buy page showed ────────────────────────────
-- Saves M and the product, once, on this buyer's unused check within
-- list_buy_check_minutes. Showing the same figures again (the occasion picker) changes
-- nothing; anything else is refused as `check`, so M can't be raised later.
create function concierge.show_list_buy_check(p_user_id uuid, p_check_id uuid, p_shown_max_cents integer,
                                              p_retailer text, p_retailer_product_id text)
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
       set shown_max_cents = p_shown_max_cents, retailer = p_retailer, retailer_product_id = p_retailer_product_id
     where id = c.id;
  elsif c.shown_max_cents <> p_shown_max_cents or c.retailer is distinct from p_retailer
        or c.retailer_product_id is distinct from p_retailer_product_id then
    raise exception 'show_list_buy_check: check' using errcode = 'P0001';
  end if;
end;
$$;

-- ─── use_list_buy_check: Buy now, before its lookup ───────────────────────────
-- Returns the M the page showed, marks the check used and counts Buy now's lookup.
-- Refused as `check` when the id is unknown, another buyer's or another gift's, never
-- showed a price, was used already or is older than list_buy_check_minutes; as
-- `user_limit` or `total_limit` at the daily limits. A refusal changes nothing. A store
-- Zinc can only check makes no second lookup, so its Buy now counts one lookup too many:
-- the safe side of the limit.
create function concierge.use_list_buy_check(p_user_id uuid, p_list_item_id uuid, p_check_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  c concierge.list_buy_checks;
  v_minutes integer := concierge.setting_int('list_buy_check_minutes');
  v_reason text;
begin
  if v_minutes is null then
    raise exception 'list_buy_check_minutes is missing' using errcode = '22023';
  end if;
  select * into c from concierge.list_buy_checks where id = p_check_id for update;
  if not found or c.user_id is distinct from p_user_id or c.list_item_id is distinct from p_list_item_id
     or c.used_at is not null or c.shown_max_cents is null
     or c.created_at < now() - make_interval(mins => v_minutes) then
    raise exception 'use_list_buy_check: check' using errcode = 'P0001';
  end if;
  v_reason := concierge.list_buy_lookup_refusal(p_user_id);
  if v_reason is not null then
    raise exception 'use_list_buy_check: %', v_reason using errcode = 'P0001';
  end if;
  update concierge.list_buy_checks set used_at = now(), lookups = lookups + 1 where id = c.id;
  return c.shown_max_cents;
end;
$$;

-- ─── reissue_list_buy_check: after price_changed ──────────────────────────────
-- Buy now's lookup came back above M, so the page shows the new figures. Their lookup
-- was counted by use_list_buy_check, so the fresh check for them counts nothing. Only
-- for this buyer's check, used within list_buy_check_minutes, never bought with, and
-- only once.
create function concierge.reissue_list_buy_check(p_user_id uuid, p_old_check_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  c concierge.list_buy_checks;
  v_minutes integer := concierge.setting_int('list_buy_check_minutes');
  v_id uuid;
begin
  if v_minutes is null then
    raise exception 'list_buy_check_minutes is missing' using errcode = '22023';
  end if;
  select * into c from concierge.list_buy_checks where id = p_old_check_id for update;
  if not found or c.user_id is distinct from p_user_id or c.used_at is null
     or c.used_at < now() - make_interval(mins => v_minutes)
     or c.bought_at is not null or c.reissued_at is not null then
    raise exception 'reissue_list_buy_check: check' using errcode = 'P0001';
  end if;
  update concierge.list_buy_checks set reissued_at = now() where id = c.id;
  insert into concierge.list_buy_checks (user_id, list_item_id, lookups) values (c.user_id, c.list_item_id, 0)
  returning id into v_id;
  return v_id;
end;
$$;

-- ─── approve_round_orders: approve_round's body, with list_buy ────────────────
-- With p_list_buy false it is today's approve_round exactly. With true (only from
-- buy_list_gift; nobody is granted this function): exactly one order, for a list idea,
-- on any open round that isn't delivered, complete, skipped or generating, beside the
-- round's other gifts, inserted with list_buy.
create function concierge.approve_round_orders(p_round_id uuid, p_user_id uuid, p_lock timestamptz, p_orders jsonb,
                                               p_list_buy boolean)
returns setof concierge.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  r concierge.gift_rounds;
  v_el jsonb;
  v_order concierge.orders;
  v_ids uuid[] := '{}';
  v_item uuid;
  a concierge.accounts;
  v_mode text;
begin
  select * into r from concierge.gift_rounds where id = p_round_id for update;
  if not found or r.user_id is distinct from p_user_id then
    raise exception 'approve_round: round not found' using errcode = 'P0001';
  end if;
  -- Who pays comes from the account, under its lock (after the round's), never
  -- from the caller. No account row pays by wallet, as before.
  select * into a from concierge.accounts where user_id = p_user_id for update;
  v_mode := coalesce(a.funding_mode, 'zinc_wallet');
  if r.locked_until is distinct from p_lock then
    raise exception 'approve_round: lease not held' using errcode = 'P0001';
  end if;
  if r.closed_at is not null
     or (not p_list_buy and r.status <> 'awaiting_approval')
     or (p_list_buy and r.status in ('delivered', 'complete', 'skipped', 'generating')) then -- New.
    raise exception 'approve_round: round is % (closed: %)', r.status, r.closed_at is not null using errcode = 'P0001';
  end if;
  -- Never on or after the ship-by deadline (the engine's UTC day), so a gift
  -- can't be approved into a round the deadline step is closing.
  if (now() at time zone 'utc')::date >= r.ship_by_deadline then
    raise exception 'approve_round: past the ship-by deadline' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_orders) <> 'array' or jsonb_array_length(p_orders) = 0 then
    raise exception 'approve_round: no orders' using errcode = 'P0001';
  end if;
  -- New: a list purchase is one gift from the list.
  if p_list_buy
     and (jsonb_array_length(p_orders) <> 1
          or not exists (select 1 from concierge.gift_ideas i
                          where i.id = (p_orders -> 0 ->> 'idea_id')::uuid and i.round_id = p_round_id
                            and i.user_id = p_user_id and i.source = 'list')) then
    raise exception 'approve_round: list_buy takes one list gift' using errcode = 'P0001';
  end if;
  -- A card buyer needs card payments on, a saved card and a phone, and the
  -- fees the buyer was shown must still be today's.
  if v_mode = 'connect' then
    perform concierge.check_card_order(a, p_orders, 'approve_round');
  end if;
  -- New: a list purchase sits beside the round's other gifts, with its own cap (T104).
  if not p_list_buy
     and exists (select 1 from concierge.orders
                  where round_id = p_round_id and status <> 'cancelled' and not (status = 'failed' and resolved)) then
    raise exception 'approve_round: round already has a live order' using errcode = 'P0001';
  end if;
  if exists (
       select 1 from jsonb_array_elements(p_orders) e
        where not exists (select 1 from concierge.gift_ideas i
                           where i.id = (e ->> 'idea_id')::uuid and i.round_id = p_round_id and i.user_id = p_user_id))
     or (select count(distinct e ->> 'idea_id') from jsonb_array_elements(p_orders) e) <> jsonb_array_length(p_orders) then
    raise exception 'approve_round: an idea isn''t this round''s' using errcode = 'P0001';
  end if;
  -- Only ideas still on offer; a rejected or selected one was replaced (an old
  -- "Buy this" link, a stale tab).
  if exists (select 1
               from jsonb_array_elements(p_orders) e
               join concierge.gift_ideas i on i.id = (e ->> 'idea_id')::uuid
              where i.status <> 'proposed') then
    raise exception 'approve_round: replaced' using errcode = 'P0001';
  end if;
  -- A list gift only while the round's person is still linked to the list it's on.
  if exists (select 1
               from jsonb_array_elements(p_orders) e
               join concierge.gift_ideas i on i.id = (e ->> 'idea_id')::uuid
              where i.list_item_id is not null
                and not lists.item_shared(i.list_item_id, r.person_id)) then
    raise exception 'approve_round: not_shared' using errcode = 'P0001';
  end if;
  -- A list gift already on one of this buyer's live orders, in any round, isn't
  -- bought again: the same rule as excluded_offers (order_is_given).
  if exists (select 1
               from jsonb_array_elements(p_orders) e
               join concierge.gift_ideas i on i.id = (e ->> 'idea_id')::uuid
               join concierge.gift_ideas i2 on i2.user_id = p_user_id and i2.list_item_id = i.list_item_id
               join concierge.orders o on o.idea_id = i2.id
              where i.list_item_id is not null
                and concierge.order_is_given(o.status, o.resolved))
     -- Nor twice in one approval: neither order exists yet, and the second claim
     -- reads as the buyer's own.
     or (select count(i.list_item_id) <> count(distinct i.list_item_id)
           from jsonb_array_elements(p_orders) e
           join concierge.gift_ideas i on i.id = (e ->> 'idea_id')::uuid) then
    raise exception 'approve_round: already_bought' using errcode = 'P0001';
  end if;
  -- A list pick someone else already claimed isn't bought too, read through
  -- lists.claim_holder (T19).
  if exists (select 1
               from jsonb_array_elements(p_orders) e
               join concierge.gift_ideas i on i.id = (e ->> 'idea_id')::uuid
              where i.list_item_id is not null
                and lists.claim_holder(i.list_item_id, p_user_id) = 'other') then
    raise exception 'approve_round: claimed' using errcode = 'P0001';
  end if;
  -- A shared address only from the owner the person links to now, so the
  -- order records who the buyer chose (T88). An owner sent as null never matches.
  -- A caller that sends no owner at all (the app before this change, during a
  -- deploy or rollback) gets the current link owner recorded instead.
  if exists (select 1
               from jsonb_array_elements(p_orders) e
              where e ->> 'address_source' = 'shared'
                and (not exists (select 1 from lists.active_link(r.person_id))
                     or (e ? 'address_owner_id'
                         and ((e ->> 'address_owner_id') is null
                              or (e ->> 'address_owner_id') is distinct from
                                 (select l.owner_id::text from lists.active_link(r.person_id) l))))) then
    raise exception 'approve_round: address changed' using errcode = 'P0001';
  end if;

  for v_el in select * from jsonb_array_elements(p_orders) loop
    insert into concierge.orders (user_id, round_id, idea_id, funding_mode, max_price_cents, fee_cents, gift_message,
                                  status, hold_reason, ship_to, ship_city, ship_state, address_source,
                                  address_owner_id,
                                  margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents,
                                  max_charge_cents, payment_method_id,
                                  list_buy) -- New.
    values (p_user_id, p_round_id, (v_el ->> 'idea_id')::uuid, v_mode, (v_el ->> 'max_price_cents')::integer,
            case when v_mode = 'connect'
                 then concierge.card_charge_cents((v_el ->> 'max_price_cents')::integer, (v_el ->> 'margin_cents')::integer, (v_el ->> 'zinc_fee_cents')::integer,
                                                        (v_el ->> 'card_fee_bps')::integer, (v_el ->> 'card_fee_fixed_cents')::integer) - (v_el ->> 'max_price_cents')::integer
                 else (v_el ->> 'fee_cents')::integer end,
            v_el ->> 'gift_message', 'held', 'retry', v_el ->> 'ship_to',
            v_el -> 'address' ->> 'city', v_el -> 'address' ->> 'state',
            v_el ->> 'address_source',
            case when v_el ->> 'address_source' = 'shared'
                 then coalesce((v_el ->> 'address_owner_id')::uuid,
                               (select l.owner_id from lists.active_link(r.person_id) l)) end,
            -- A card order saves the fees it was approved with (the ones the buyer
            -- saw, checked against today's settings above), the most the card can be
            -- charged, and the card itself; it is only ever sent on that card.
            case when v_mode = 'connect' then (v_el ->> 'margin_cents')::integer end,
            case when v_mode = 'connect' then (v_el ->> 'zinc_fee_cents')::integer end,
            case when v_mode = 'connect' then (v_el ->> 'card_fee_bps')::integer end,
            case when v_mode = 'connect' then (v_el ->> 'card_fee_fixed_cents')::integer end,
            case when v_mode = 'connect' then concierge.card_charge_cents((v_el ->> 'max_price_cents')::integer, (v_el ->> 'margin_cents')::integer, (v_el ->> 'zinc_fee_cents')::integer,
                                                        (v_el ->> 'card_fee_bps')::integer, (v_el ->> 'card_fee_fixed_cents')::integer) end,
            case when v_mode = 'connect' then a.stripe_payment_method_id end,
            p_list_buy) -- New.
    returning * into v_order;
    insert into concierge.order_addresses (order_id, user_id, recipient_first_name, recipient_last_name, address_line1,
                                           address_line2, city, state, zip, country, phone)
    values (v_order.id, p_user_id, v_el -> 'address' ->> 'recipient_first_name', v_el -> 'address' ->> 'recipient_last_name',
            v_el -> 'address' ->> 'address_line1', v_el -> 'address' ->> 'address_line2', v_el -> 'address' ->> 'city',
            v_el -> 'address' ->> 'state', v_el -> 'address' ->> 'zip', v_el -> 'address' ->> 'country',
            v_el -> 'address' ->> 'phone');
    update concierge.gift_ideas set status = 'selected' where id = v_order.idea_id
    returning list_item_id into v_item;
    -- A friend's claim that landed after the check above wins; the buyer's own
    -- claim (another pick or order of theirs on the same item) is fine.
    if v_item is not null
       and not lists.claim_for_order(v_item, p_user_id)
       and lists.claim_holder(v_item, p_user_id) <> 'mine' then
      raise exception 'approve_round: claimed' using errcode = 'P0001';
    end if;
    v_ids := v_ids || v_order.id;
  end loop;

  update concierge.gift_rounds set approved_at = now() where id = p_round_id;
  perform concierge.reconcile_round(p_round_id);
  return query select * from concierge.orders where id = any (v_ids);
end;
$$;
-- Nobody, the server included: list_buy comes only from buy_list_gift.
revoke all on function concierge.approve_round_orders(uuid, uuid, timestamptz, jsonb, boolean)
  from public, anon, authenticated, service_role;

-- ─── approve_round: the round screen's approval, unchanged ────────────────────
create or replace function concierge.approve_round(p_round_id uuid, p_user_id uuid, p_lock timestamptz, p_orders jsonb)
returns setof concierge.orders
language sql
security definer
set search_path = ''
as $$
  select * from concierge.approve_round_orders(p_round_id, p_user_id, p_lock, p_orders, false);
$$;

-- ─── occasion_budget_cents: a new round's budget ──────────────────────────────
-- The occasion's own budget for the person, else the person's budget for any occasion,
-- else the buyer's default for the relationship (T73); null is no budget (D36). The one
-- place this rule lives: round_candidates and buy_list_gift both read it.
create function concierge.occasion_budget_cents(p_occasion_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(b.amount_cents, base.amount_cents, d.base_amount_cents)
    from concierge.occasions o
    join public.people p on p.id = o.person_id and p.user_id = o.user_id
    left join concierge.budgets b on b.person_id = o.person_id and b.occasion_kind = o.kind
    left join concierge.budgets base on base.person_id = o.person_id and base.occasion_kind = 'any'
    left join concierge.budget_defaults d on d.user_id = o.user_id and d.relationship = p.relationship
   where o.id = p_occasion_id;
$$;
revoke all on function concierge.occasion_budget_cents(uuid) from public, anon, authenticated, service_role;

-- ─── round_candidates: same results, its budget from occasion_budget_cents ────
-- As 20261117100000_idea_engine.sql; only the budget line differs (New).
create or replace function concierge.round_candidates(p_today date)
returns table (user_id uuid, person_id uuid, occasion_id uuid, kind text, month integer, day integer, budget_cents integer)
language sql
stable
security definer
set search_path = ''
as $$
  select
    o.user_id,
    o.person_id,
    o.id,
    o.kind,
    o.month,
    o.day,
    concierge.occasion_budget_cents(o.id) -- New.
  from concierge.occasions o
  join public.people p on p.id = o.person_id and p.user_id = o.user_id
  where o.enabled
    and o.deleted_at is null
    and p.deleted_at is null
    and concierge.has_paid_features(o.user_id);
$$;

-- ─── buy_list_gift: Buy now's one transaction ─────────────────────────────────
-- p_round: the dates planRoundStart gives the occasion (occasion_year, occasion_date,
-- ship_by_deadline, start_date, late), used only when the round is created. p_idea:
-- today's quote for the list gift, as save_ideas takes an idea. p_order: an
-- approve_round element without idea_id. Returns {"round_id", "lock", "order_id"}; the
-- app places the order under that lease and gives it back.
-- Refusals, each raised as P0001 'buy_list_gift: <code>' so the app parses one prefix:
-- off, check, changed, not_yours, not_shared, bad_dates, busy, arrived, closed,
-- generating, wallet, past_ship_by, replaced, price_changed, and the approval's own
-- (claimed, already_bought, address_changed, fees_changed and the card refusals
-- connect_off and no_card).
-- Locks: the round, then the account, before any check about them, as approve_round.
create function concierge.buy_list_gift(p_user_id uuid, p_person_id uuid, p_occasion_id uuid, p_list_item_id uuid,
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
  -- Today's quote must be for the product the Buy page showed.
  if q.retailer is distinct from c.retailer or q.retailer_product_id is distinct from c.retailer_product_id then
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

-- ─── drop_failed_order: Remove this gift ──────────────────────────────────────
create or replace function concierge.drop_failed_order(p_round_id uuid, p_user_id uuid, p_lock timestamptz, p_failed_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r concierge.gift_rounds;
  v_old concierge.orders;
  v_item uuid;
  v_company boolean; -- New.
  v_start date; -- New.
begin
  select * into r from concierge.gift_rounds where id = p_round_id for update;
  if not found or r.user_id is distinct from p_user_id or r.locked_until is distinct from p_lock then
    raise exception 'drop_failed_order: lease not held' using errcode = 'P0001';
  end if;
  -- Open, and before the ship-by deadline (the engine's UTC day), as replace_failed_order.
  if r.closed_at is not null or r.status <> 'needs_attention'
     or (now() at time zone 'utc')::date >= r.ship_by_deadline then
    raise exception 'drop_failed_order: not open' using errcode = 'P0001';
  end if;
  select * into v_old from concierge.orders
   where id = p_failed_order_id and round_id = p_round_id and user_id = p_user_id
     and status = 'failed' and not resolved
     for update;
  if not found then
    raise exception 'drop_failed_order: not current' using errcode = 'P0001';
  end if;
  -- New: anything else still in play, as approve_round counts a live order. Then only
  -- this gift goes, and the round follows the others.
  v_company := exists (select 1 from concierge.orders
                        where round_id = p_round_id and id <> v_old.id
                          and status <> 'cancelled' and not (status = 'failed' and resolved));

  -- Resolved, it's no longer untold, so no later email tells it again. No
  -- fail:<id> key: a store cancel's refund is still told by the daily news (T89).
  update concierge.orders set resolved = true where id = v_old.id;
  if v_old.failure_type in ('address_withdrawn', 'address_rejected', 'card_needed') then
    update concierge.gift_ideas set status = 'proposed' where id = v_old.idea_id and status = 'selected';
  end if;

  select i.list_item_id into v_item from concierge.gift_ideas i where i.id = v_old.idea_id;
  if v_item is not null
     and not exists (select 1
                       from concierge.gift_ideas i2
                       join concierge.orders o on o.idea_id = i2.id
                      where i2.user_id = p_user_id and i2.list_item_id = v_item
                        and concierge.order_is_given(o.status, o.resolved)) then
    perform lists.release_for_order(v_item, p_user_id);
  end if;

  -- New: next to another gift, the round's status comes from the others.
  if v_company then
    perform concierge.reconcile_round(p_round_id);
    return;
  end if;

  -- New: the only idea of a round a list buy made. The occasion goes back to its normal
  -- round: the list idea is rejected, so the idea run saves fresh ideas, and the round is
  -- due on its normal start date (or now, and late, past it), as planRoundStart plans it.
  if v_old.list_buy and not exists (select 1 from concierge.gift_ideas
                                     where round_id = p_round_id and id <> v_old.idea_id) then
    if concierge.setting_int('planning_delivery_days') is null or concierge.setting_int('safety_buffer_days') is null
       or concierge.setting_int('round_lead_days') is null then
      raise exception 'planning_delivery_days, safety_buffer_days or round_lead_days is missing' using errcode = '22023';
    end if;
    -- roundStartDate in packages/core/src/schedule.ts; the two must agree.
    v_start := r.occasion_date - (concierge.setting_int('planning_delivery_days') + concierge.setting_int('safety_buffer_days')
                                  + concierge.setting_int('round_lead_days'));
    update concierge.gift_ideas set status = 'rejected' where id = v_old.idea_id;
    update concierge.gift_rounds
       set status = 'scheduled', attention_reason = null,
           next_action_at = greatest(v_start::timestamp at time zone 'utc', now()),
           late = (now() at time zone 'utc')::date > v_start
     where id = p_round_id;
    return;
  end if;

  -- Back to choosing, due now: a failure left the round waiting for its
  -- deadline, so the next tick plans the approval steps again. Reminders
  -- already sent stay sent; the latest one that came due goes out, and the
  -- deadline still closes the round.
  update concierge.gift_rounds
     set status = 'awaiting_approval', attention_reason = null, next_action_at = now()
   where id = p_round_id;
end;
$$;

-- ─── replace_failed_order ────────────────────────────────────────────────────
create or replace function concierge.replace_failed_order(p_round_id uuid, p_user_id uuid, p_lock timestamptz,
                                                          p_failed_order_id uuid, p_order jsonb)
returns setof concierge.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  r concierge.gift_rounds;
  v_old concierge.orders;
  v_idea concierge.gift_ideas;
  v_found boolean;
  v_same boolean;
  v_old_item uuid;
  v_new_total integer := (p_order ->> 'new_total_cents')::integer;
  v_order concierge.orders;
  a concierge.accounts;
  v_mode text;
  v_new_goods integer := (p_order ->> 'new_goods_cents')::integer;
begin
  select * into r from concierge.gift_rounds where id = p_round_id for update;
  if not found or r.user_id is distinct from p_user_id or r.locked_until is distinct from p_lock then
    raise exception 'replace_failed_order: lease not held' using errcode = 'P0001';
  end if;
  -- who pays, from the account under its lock, as approve_round.
  select * into a from concierge.accounts where user_id = p_user_id for update;
  v_mode := coalesce(a.funding_mode, 'zinc_wallet');
  -- Open, and before the ship-by deadline (the engine's UTC day), as approve_round.
  if r.closed_at is not null or r.status <> 'needs_attention'
     or (now() at time zone 'utc')::date >= r.ship_by_deadline then
    raise exception 'replace_failed_order: not open' using errcode = 'P0001';
  end if;
  select * into v_old from concierge.orders
   where id = p_failed_order_id and round_id = p_round_id and user_id = p_user_id
     and status = 'failed' and not resolved
     for update;
  if not found then
    raise exception 'replace_failed_order: not current' using errcode = 'P0001';
  end if;

  -- Only an idea still on offer, or the failed order's own one when the gift
  -- itself was fine: a price rise or an address failure.
  select * into v_idea from concierge.gift_ideas
   where id = (p_order ->> 'idea_id')::uuid and round_id = p_round_id and user_id = p_user_id;
  v_found := found;
  v_same := v_found and v_idea.id = v_old.idea_id;
  if not v_found
     or (v_same and v_old.failure_type not in ('price_up', 'address_withdrawn', 'address_rejected', 'card_needed'))
     or (not v_same and v_idea.status <> 'proposed') then
    raise exception 'replace_failed_order: replaced' using errcode = 'P0001';
  end if;
  -- New: a failed list purchase is fixed only as the same gift, never by a round idea,
  -- which as list_buy would escape the round's budget (T104).
  if v_old.list_buy and not v_same then
    raise exception 'replace_failed_order: replaced' using errcode = 'P0001';
  end if;

  -- A price-up re-buy, once per gift, at the price the buyer saw.
  if v_same and v_old.failure_type = 'price_up' then
    if exists (select 1 from concierge.orders o
                where o.idea_id = v_idea.id and o.id <> v_old.id
                  and o.status = 'failed' and o.failure_type = 'price_up' and o.resolved) then
      raise exception 'replace_failed_order: once' using errcode = 'P0001';
    end if;
    if v_new_total is null or v_new_total <= 0 then
      raise exception 'replace_failed_order: no new total' using errcode = 'P0001';
    end if;
  end if;

  -- An address failure ships to a fixed address with its snapshot saved, never
  -- re-read from the recipient.
  if v_old.failure_type in ('address_withdrawn', 'address_rejected')
     and not coalesce(p_order ->> 'ship_to' in ('buyer', 'other') and p_order ->> 'address_source' = 'own', false) then
    raise exception 'replace_failed_order: fixed address' using errcode = 'P0001';
  end if;

  -- a card buyer's replacement passes the same card checks as approving.
  if v_mode = 'connect' then
    perform concierge.check_card_order(a, jsonb_build_array(p_order), 'replace_failed_order');
  end if;

  -- A shared address only from the owner the person links to now, as
  -- approve_round, including its rule for a caller that sends no owner (T88).
  if p_order ->> 'address_source' = 'shared'
     and (not exists (select 1 from lists.active_link(r.person_id))
          or (p_order ? 'address_owner_id'
              and ((p_order ->> 'address_owner_id') is null
                   or (p_order ->> 'address_owner_id') is distinct from
                      (select l.owner_id::text from lists.active_link(r.person_id) l)))) then
    raise exception 'replace_failed_order: address changed' using errcode = 'P0001';
  end if;

  -- The list checks, as approve_round's, through the lists product's functions (T19).
  if v_idea.list_item_id is not null then
    if not lists.item_shared(v_idea.list_item_id, r.person_id) then
      raise exception 'replace_failed_order: not_shared' using errcode = 'P0001';
    end if;
    -- On another of this buyer's live orders, in any round (order_is_given).
    -- The failed order being replaced doesn't count.
    if exists (select 1
                 from concierge.gift_ideas i2
                 join concierge.orders o on o.idea_id = i2.id
                where i2.user_id = p_user_id and i2.list_item_id = v_idea.list_item_id
                  and o.id <> v_old.id
                  and concierge.order_is_given(o.status, o.resolved)) then
      raise exception 'replace_failed_order: already_bought' using errcode = 'P0001';
    end if;
    if lists.claim_holder(v_idea.list_item_id, p_user_id) = 'other' then
      raise exception 'replace_failed_order: claimed' using errcode = 'P0001';
    end if;
  end if;

  if v_new_goods is null and v_new_total > 0 and concierge.setting_int('zinc_order_fee_cents') is null then
    raise exception 'replace_failed_order: missing setting zinc_order_fee_cents';
  end if;
  update concierge.orders set resolved = true where id = v_old.id;
  -- placeRound's cap re-check follows the new price. So does a card gift
  -- bought again at today's price, and the goods move with the total.
  if v_same and (v_old.failure_type = 'price_up' or (v_old.failure_type = 'card_needed' and v_new_total > 0)) then
    update concierge.gift_ideas
       set est_total_cents = v_new_total,
           -- A caller that sends only the total sent a wallet total, which includes Zinc's fee.
           goods_cents = coalesce(v_new_goods, v_new_total - concierge.setting_int('zinc_order_fee_cents')),
           -- A round with no budget has nothing to be over.
           over_budget = coalesce(v_new_total > r.budget_cents, false)
     where id = v_idea.id;
  end if;

  insert into concierge.orders (user_id, round_id, idea_id, funding_mode, max_price_cents, fee_cents, gift_message,
                                status, hold_reason, ship_to, ship_city, ship_state, address_source,
                                address_owner_id,
                                margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents,
                                max_charge_cents, payment_method_id,
                                list_buy) -- New.
  values (p_user_id, p_round_id, v_idea.id, v_mode, (p_order ->> 'max_price_cents')::integer,
          case when v_mode = 'connect'
               then concierge.card_charge_cents((p_order ->> 'max_price_cents')::integer, (p_order ->> 'margin_cents')::integer, (p_order ->> 'zinc_fee_cents')::integer,
                                                        (p_order ->> 'card_fee_bps')::integer, (p_order ->> 'card_fee_fixed_cents')::integer) - (p_order ->> 'max_price_cents')::integer
               else (p_order ->> 'fee_cents')::integer end,
          p_order ->> 'gift_message', 'held', 'retry', p_order ->> 'ship_to',
          p_order -> 'address' ->> 'city', p_order -> 'address' ->> 'state', p_order ->> 'address_source',
          case when p_order ->> 'address_source' = 'shared'
               then coalesce((p_order ->> 'address_owner_id')::uuid,
                             (select l.owner_id from lists.active_link(r.person_id) l)) end,
          -- today's fees (as checked) and card, as approve_round.
          case when v_mode = 'connect' then (p_order ->> 'margin_cents')::integer end,
          case when v_mode = 'connect' then (p_order ->> 'zinc_fee_cents')::integer end,
          case when v_mode = 'connect' then (p_order ->> 'card_fee_bps')::integer end,
          case when v_mode = 'connect' then (p_order ->> 'card_fee_fixed_cents')::integer end,
          case when v_mode = 'connect' then concierge.card_charge_cents((p_order ->> 'max_price_cents')::integer, (p_order ->> 'margin_cents')::integer, (p_order ->> 'zinc_fee_cents')::integer,
                                                        (p_order ->> 'card_fee_bps')::integer, (p_order ->> 'card_fee_fixed_cents')::integer) end,
          case when v_mode = 'connect' then a.stripe_payment_method_id end,
          v_old.list_buy) -- New: the re-buy keeps the mark.
  returning * into v_order;
  insert into concierge.order_addresses (order_id, user_id, recipient_first_name, recipient_last_name, address_line1,
                                         address_line2, city, state, zip, country, phone)
  values (v_order.id, p_user_id, p_order -> 'address' ->> 'recipient_first_name', p_order -> 'address' ->> 'recipient_last_name',
          p_order -> 'address' ->> 'address_line1', p_order -> 'address' ->> 'address_line2', p_order -> 'address' ->> 'city',
          p_order -> 'address' ->> 'state', p_order -> 'address' ->> 'zip', p_order -> 'address' ->> 'country',
          p_order -> 'address' ->> 'phone');
  update concierge.gift_ideas set status = 'selected' where id = v_idea.id;
  -- Another idea replaced a list gift: its claim goes back to the list unless
  -- the gift is still on another of this buyer's live orders, as
  -- reconcile_round guards its release.
  if not v_same then
    select i.list_item_id into v_old_item from concierge.gift_ideas i where i.id = v_old.idea_id;
    if v_old_item is not null
       and not exists (select 1
                         from concierge.gift_ideas i2
                         join concierge.orders o on o.idea_id = i2.id
                        where i2.user_id = p_user_id and i2.list_item_id = v_old_item
                          and concierge.order_is_given(o.status, o.resolved)) then
      perform lists.release_for_order(v_old_item, p_user_id);
    end if;
  end if;
  -- A friend's claim that landed after the check above wins; the buyer's own is fine.
  if v_idea.list_item_id is not null
     and not lists.claim_for_order(v_idea.list_item_id, p_user_id)
     and lists.claim_holder(v_idea.list_item_id, p_user_id) <> 'mine' then
    raise exception 'replace_failed_order: claimed' using errcode = 'P0001';
  end if;

  perform concierge.reconcile_round(p_round_id);
  return next v_order;
end;
$$;

-- ─── fail_order_row: an address Zinc rejected ─────────────────────────────────
create or replace function concierge.fail_order_row(p_order concierge.orders, p_failure_type text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new uuid;
  -- A shared address Zinc rejected ends the order. Only its owner could fix it,
  -- so there's no replacement waiting on the buyer (T61).
  v_type text := case when p_failure_type = 'invalid_shipping_address' and p_order.address_source = 'shared'
                      then 'address_rejected'
                      -- a card the bank refused ends a card order with nothing bought; a
                      -- wallet order has no card of ours, so it's an ordinary failure.
                      when p_failure_type = 'card_declined' and p_order.funding_mode = 'connect' then 'card_needed'
                      when p_failure_type = 'card_declined' then 'failed'
                      else p_failure_type end;
begin
  update concierge.orders
     set status = 'failed',
         failure_type = v_type,
         hold_reason = null,
         resolved = (v_type = 'invalid_shipping_address'),
         -- The round already closed, so the engine won't tell the buyer; the app does.
         failed_after_close = exists (select 1 from concierge.gift_rounds where id = p_order.round_id and closed_at is not null)
   where id = p_order.id;

  -- A share that was withdrawn leaves nothing of the address on the order, in
  -- this same transaction (T42, decision 43).
  if v_type = 'address_withdrawn' then
    delete from concierge.order_addresses where order_id = p_order.id;
    update concierge.orders set ship_city = '', ship_state = '' where id = p_order.id;
  end if;

  -- a declined card is cleared from the account if it's still the saved one, so
  -- every gift waiting on it stops at begin_placing too. A card saved since stays.
  if p_failure_type = 'card_declined' and p_order.funding_mode = 'connect' then
    update concierge.accounts set stripe_payment_method_id = null
     where user_id = p_order.user_id and stripe_payment_method_id = p_order.payment_method_id;
  end if;

  if v_type = 'invalid_shipping_address'
     and not exists (select 1 from concierge.gift_rounds where id = p_order.round_id and closed_at is not null)
     and not exists (select 1 from concierge.orders
                      where idea_id = p_order.idea_id and status not in ('failed', 'cancelled', 'refunded')) then
    insert into concierge.orders (user_id, round_id, idea_id, provider, funding_mode, max_price_cents, is_gift, gift_message,
                                  fee_cents, status, hold_reason, ship_to, ship_city, ship_state, address_source,
                                  address_owner_id, margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents,
                                  max_charge_cents, payment_method_id,
                                  list_buy) -- New.
    values (p_order.user_id, p_order.round_id, p_order.idea_id, p_order.provider, p_order.funding_mode, p_order.max_price_cents,
            p_order.is_gift, p_order.gift_message, p_order.fee_cents, 'held', 'address', p_order.ship_to, p_order.ship_city,
            p_order.ship_state, p_order.address_source,
            p_order.address_owner_id, p_order.margin_cents, p_order.zinc_fee_cents, p_order.card_fee_bps,
            p_order.card_fee_fixed_cents, p_order.max_charge_cents, p_order.payment_method_id,
            p_order.list_buy) -- New: the order made again keeps the mark.
    returning id into v_new;
    -- No address snapshot: begin_placing needs a fresh, valid one before it sends.
  end if;
end;
$$;

-- ─── grants ───────────────────────────────────────────────────────────────────
-- Server only.
revoke all on function concierge.list_buy_lookup_refusal(uuid) from public, anon, authenticated, service_role;
revoke all on function concierge.take_list_buy_check(uuid, uuid) from public, anon, authenticated;
grant execute on function concierge.take_list_buy_check(uuid, uuid) to service_role;
revoke all on function concierge.show_list_buy_check(uuid, uuid, integer, text, text) from public, anon, authenticated;
grant execute on function concierge.show_list_buy_check(uuid, uuid, integer, text, text) to service_role;
revoke all on function concierge.use_list_buy_check(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function concierge.use_list_buy_check(uuid, uuid, uuid) to service_role;
revoke all on function concierge.reissue_list_buy_check(uuid, uuid) from public, anon, authenticated;
grant execute on function concierge.reissue_list_buy_check(uuid, uuid) to service_role;
revoke all on function concierge.buy_list_gift(uuid, uuid, uuid, uuid, uuid, jsonb, jsonb, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function concierge.buy_list_gift(uuid, uuid, uuid, uuid, uuid, jsonb, jsonb, jsonb, timestamptz) to service_role;
