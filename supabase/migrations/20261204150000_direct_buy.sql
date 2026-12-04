-- Buying an AI idea or a saved gift straight: the direct buy (T111). It is the list buy
-- (T104) with a source, so every guard is written once.
--
--   1. A price check has a source: `list` (list_item_id, as before), `idea` (an AI idea on
--      Gift ideas) or `saved` (a saved gift), the last two by source_id. take_ and
--      use_direct_buy_check count against the list buy's daily limits; show_, count_ and
--      reissue_list_buy_check work by check id for both kinds.
--   2. list_buy_round is buy_list_gift's round step, moved as it is: the dates, this year's
--      round found or created, the round then the account locked, the refusals (arrived,
--      closed, generating, busy, wallet, past_ship_by, bad_dates) and the lease. Each buy
--      function checks the person, the occasion and its own gift first, so the refusal order
--      is unchanged, then re-raises the step's codes under its own prefix.
--   3. buy_direct_gift orders the gift as a `direct` idea on the occasion's round, marked
--      list_buy: its own cap, outside the round's budget, no list claim. A `direct` idea is
--      neither a list gift nor an AI idea, so no reader takes it for one.
--   4. Double buys: the same store (case-blind; round ideas save `amazon`, list and direct
--      buys `Amazon`) and product id for the person is already_bought, whichever way it was
--      bought, while that order is in progress, or when it was given for this same round
--      (occasion and year). Once delivered, another occasion or a later year can buy it
--      again (owner, 2026-12-04). buy_list_gift and the round approval (approve_round_orders)
--      gain the same check (product_given).
--   5. The product bought is the source's (an AI idea's store and product id, a saved gift's
--      product id), priced live at Buy and Buy now. A product on the person's linked list is
--      refused (on_list): the app buys it as that list gift, so it's claimed.
--
-- A failed direct buy is fixed as a list buy is: drop_failed_order and replace_failed_order
-- key on orders.list_buy, unchanged.
--
-- Copied functions start from their latest definitions: use_list_buy_check,
-- reissue_list_buy_check and approve_round_orders in 20261202130000_list_buy.sql, buy_list_gift in
-- 20261202190000_list_buy_link.sql. Only the lines marked New differ; lines that moved to
-- list_buy_round are gone from buy_list_gift. Same signatures, so create or replace keeps
-- their grants. Expand-only (E7): a wider check, two columns, a relaxed not null, a setting
-- and new functions. Off switches: direct_buy_enabled, and list_buy_enabled covers it too.

-- ─── gift_ideas.source: 'direct' ──────────────────────────────────────────────
alter table concierge.gift_ideas drop constraint gift_ideas_source_check;
alter table concierge.gift_ideas
  add constraint gift_ideas_source_check check (source in ('generated', 'list', 'direct'));
comment on column concierge.gift_ideas.source is
  'generated: an AI idea. list: a gift on the person''s list (list_item_id). direct: an AI idea or a saved gift bought straight (buy_direct_gift), on no list.';

-- ─── list_buy_checks: a source ────────────────────────────────────────────────
alter table concierge.list_buy_checks
  add column source text not null default 'list' check (source in ('list', 'idea', 'saved')),
  add column source_id uuid,
  alter column list_item_id drop not null,
  add constraint list_buy_checks_list_item_matches_source check ((source = 'list') = (list_item_id is not null)),
  add constraint list_buy_checks_source_id_matches_source check ((source = 'list') = (source_id is null));
comment on column concierge.list_buy_checks.source is
  'What is being bought: list (list_item_id), idea (an AI idea on Gift ideas) or saved (a saved gift), the last two by source_id.';
comment on column concierge.list_buy_checks.source_id is
  'The AI idea (gift_ideas) or saved gift (saved_gifts) a direct check is for; null for a list check.';

-- ─── settings ─────────────────────────────────────────────────────────────────
insert into concierge.app_settings (key, value, description) values
  ('direct_buy_enabled', '0', 'Switch for buying an AI idea or a saved gift straight (the direct buy): 1 shows Buy on them and takes the purchases, 0 hides Buy and refuses them. Needs list_buy_enabled 1 too. Gifts already bought carry on.')
on conflict (key) do nothing;

-- ─── lists.shared_item_matching: a product on the person's linked list ─────────
-- The gift on the list the person is linked to now that is this product, matched as the
-- list matches its own gifts (lists.match_key: an Amazon ASIN, else the link without
-- tracking), or null. Read by buy_direct_gift and the server (T19).
create function lists.shared_item_matching(p_person_id uuid, p_url text, p_asin text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select i.id
    from lists.active_link(p_person_id) a
    join lists.list_items i on i.list_id = a.list_id
   where i.match_key = lists.match_key(p_url, p_asin)
   order by i.position
   limit 1;
$$;
revoke all on function lists.shared_item_matching(uuid, text, text) from public, anon, authenticated;
grant execute on function lists.shared_item_matching(uuid, text, text) to service_role;

-- ─── product_given: already_bought's product key ──────────────────────────────
-- The same store (case-blind; an idea saved without one is Amazon's, as excluded_offers
-- reads it) and product id on one of this buyer's orders for this person, however it was
-- bought (a round pick, a list buy or a direct buy), that is either still in progress (given,
-- order_is_given, and not delivered yet) or given for p_round_id itself, the same occasion
-- in the same year, delivered included. A product delivered for another occasion, or in an
-- earlier year, can be bought again (owner, 2026-12-04). AI ideas still never suggest a
-- given product (excluded_offers, unchanged).
create function concierge.product_given(p_user_id uuid, p_person_id uuid, p_round_id uuid, p_retailer text,
                                        p_product_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from concierge.orders o
      join concierge.gift_rounds r on r.id = o.round_id
      join concierge.gift_ideas i on i.id = o.idea_id
     where o.user_id = p_user_id and r.person_id = p_person_id
       and i.retailer_product_id = p_product_id
       and lower(coalesce(i.retailer, 'amazon')) = lower(coalesce(p_retailer, 'amazon'))
       and concierge.order_is_given(o.status, o.resolved)
       and (o.status <> 'delivered' or o.round_id = p_round_id));
$$;
revoke all on function concierge.product_given(uuid, uuid, uuid, text, text) from public, anon, authenticated, service_role;

-- ─── take_direct_buy_check: Buy's counted lookup ──────────────────────────────
-- As take_list_buy_check, for an AI idea or a saved gift. {"ok": true, "check_id"} with
-- the lookup counted, or {"ok": false, "reason"} with nothing recorded.
create function concierge.take_direct_buy_check(p_user_id uuid, p_source text, p_source_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text;
  v_id uuid;
begin
  if p_source is null or p_source not in ('idea', 'saved') or p_source_id is null then
    raise exception 'take_direct_buy_check: check' using errcode = 'P0001';
  end if;
  -- Switched off, nothing is taken or counted (its own switch, and the list buy's).
  if concierge.setting_int('list_buy_enabled') is distinct from 1
     or concierge.setting_int('direct_buy_enabled') is distinct from 1 then
    return jsonb_build_object('ok', false, 'reason', 'off');
  end if;
  v_reason := concierge.list_buy_lookup_refusal(p_user_id);
  if v_reason is not null then
    return jsonb_build_object('ok', false, 'reason', v_reason);
  end if;
  insert into concierge.list_buy_checks (user_id, source, source_id) values (p_user_id, p_source, p_source_id)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'check_id', v_id);
end;
$$;

-- ─── use_direct_buy_check: Buy now, before its lookup ─────────────────────────
-- As use_list_buy_check: returns the M the page showed, marks the check used and counts
-- Buy now's lookup. Refused as `check` when the id is unknown, another buyer's, another
-- source's or gift's, never showed a price, was used already or is stale; as `user_limit`
-- or `total_limit` at the daily limits; as `off` when either switch is off. A refusal
-- changes nothing.
create function concierge.use_direct_buy_check(p_user_id uuid, p_source text, p_source_id uuid, p_check_id uuid)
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
  -- Switched off, nothing is used or counted.
  if concierge.setting_int('list_buy_enabled') is distinct from 1
     or concierge.setting_int('direct_buy_enabled') is distinct from 1 then
    raise exception 'use_direct_buy_check: off' using errcode = 'P0001';
  end if;
  select * into c from concierge.list_buy_checks where id = p_check_id for update;
  if not found or c.user_id is distinct from p_user_id or c.source = 'list'
     or c.source is distinct from p_source or c.source_id is distinct from p_source_id
     or c.used_at is not null or c.shown_max_cents is null
     or c.created_at < now() - make_interval(mins => v_minutes) then
    raise exception 'use_direct_buy_check: check' using errcode = 'P0001';
  end if;
  v_reason := concierge.list_buy_lookup_refusal(p_user_id);
  if v_reason is not null then
    raise exception 'use_direct_buy_check: %', v_reason using errcode = 'P0001';
  end if;
  update concierge.list_buy_checks set used_at = now(), lookups = lookups + 1 where id = c.id;
  return c.shown_max_cents;
end;
$$;

-- ─── use_list_buy_check: never a direct check ─────────────────────────────────
-- As 20261202130000_list_buy.sql; only the line marked New differs.
create or replace function concierge.use_list_buy_check(p_user_id uuid, p_list_item_id uuid, p_check_id uuid)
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
     or c.source <> 'list' -- New: a direct check is never a list one, even with no list gift given.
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

-- ─── reissue_list_buy_check: the fresh check keeps its source ─────────────────
create or replace function concierge.reissue_list_buy_check(p_user_id uuid, p_old_check_id uuid)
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
  insert into concierge.list_buy_checks (user_id, list_item_id, lookups, source, source_id) -- New.
  values (c.user_id, c.list_item_id, 0, c.source, c.source_id) -- New.
  returning id into v_id;
  return v_id;
end;
$$;

-- ─── approve_round_orders: list_buy takes a direct buy's gift too ─────────────
-- Still exactly one order; only buy_list_gift and buy_direct_gift call it with true.
create or replace function concierge.approve_round_orders(p_round_id uuid, p_user_id uuid, p_lock timestamptz, p_orders jsonb,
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
                            and i.user_id = p_user_id and i.source in ('list', 'direct'))) then -- New: or a direct buy's gift.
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
           join concierge.gift_ideas i on i.id = (e ->> 'idea_id')::uuid)
     -- New: nor a product already bought for this person and still in progress, or given for
     -- this round, however it was bought (a direct buy on Gift ideas, then "Buy this" on
     -- another occasion's round; T111).
     or exists (select 1
                  from jsonb_array_elements(p_orders) e
                  join concierge.gift_ideas i on i.id = (e ->> 'idea_id')::uuid
                 where i.retailer_product_id is not null
                   and concierge.product_given(p_user_id, r.person_id, p_round_id, i.retailer, i.retailer_product_id)) then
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

-- ─── list_buy_round: the round step both buys share ───────────────────────────
-- buy_list_gift's lines from the date checks to the lease, as they were. The caller has
-- already checked the person and the occasion are the buyer's (and its own gift), so the
-- refusal order is unchanged. Raises 'list_buy_round: <code>' (bad_dates, arrived, closed,
-- generating, busy, wallet, past_ship_by); each caller re-raises it under its own prefix.
-- Locks: the round, then the account. Returns the round and the lease it took.
create function concierge.list_buy_round(p_user_id uuid, p_person_id uuid, p_occasion_id uuid, p_round jsonb,
                                         p_now timestamptz)
returns table (round_id uuid, lock timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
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
  v_kind_ok boolean;
begin
  if v_lock_minutes is null then
    raise exception 'round_lock_minutes is missing' using errcode = '22023';
  end if;
  -- The caller checked it's this buyer's person's occasion, switched on.
  select * into o from concierge.occasions where id = p_occasion_id and person_id = p_person_id and user_id = p_user_id;
  if not found then
    raise exception 'list_buy_round: not_yours' using errcode = 'P0001';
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
    raise exception 'list_buy_round: bad_dates' using errcode = 'P0001';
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
    raise exception 'list_buy_round: arrived' using errcode = 'P0001';
  end if;
  if r.status = 'skipped' or r.closed_at is not null then
    raise exception 'list_buy_round: closed' using errcode = 'P0001';
  end if;
  -- An idea search may be under way.
  if r.status = 'generating' then
    raise exception 'list_buy_round: generating' using errcode = 'P0001';
  end if;
  -- Someone holds its lease (an idea run, the tick, another tab), or a gift is held,
  -- being placed or unconfirmed: placing would carry the new gift along, or it would
  -- wait on the hold.
  if (r.locked_until is not null and r.locked_until >= p_now)
     or exists (select 1 from concierge.orders
                 where round_id = r.id and status in ('held', 'placing', 'unconfirmed')) then
    raise exception 'list_buy_round: busy' using errcode = 'P0001';
  end if;
  -- Card buyers only, and a round never mixes how it's paid.
  if a.funding_mode is distinct from 'connect'
     or exists (select 1 from concierge.orders
                 where round_id = r.id and funding_mode <> 'connect' and concierge.order_is_given(status, resolved)) then
    raise exception 'list_buy_round: wallet' using errcode = 'P0001';
  end if;
  if v_today >= r.ship_by_deadline then
    raise exception 'list_buy_round: past_ship_by' using errcode = 'P0001';
  end if;

  -- The lease, as claim_round_now takes it.
  v_lock := p_now + make_interval(mins => v_lock_minutes);
  update concierge.gift_rounds set locked_until = v_lock, attempts = attempts + 1 where id = r.id;
  return query select r.id, v_lock; -- New.
end;
$$;
-- Nobody, the server included: only the two buy functions, after their own checks.
revoke all on function concierge.list_buy_round(uuid, uuid, uuid, jsonb, timestamptz)
  from public, anon, authenticated, service_role;

-- ─── buy_list_gift: the round step from list_buy_round ────────────────────────
-- As 20261202190000_list_buy_link.sql; only the lines marked New differ.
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
  o concierge.occasions;
  v_round uuid; -- New.
  v_lock timestamptz;
  q concierge.gift_ideas := jsonb_populate_record(null::concierge.gift_ideas, p_idea);
  v_idea concierge.gift_ideas;
  v_order concierge.orders;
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
     or c.source <> 'list' -- New: a direct check is never a list one, even with no list gift given.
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

  -- New: the dates, this year's round, its locks and refusals, and the lease are
  -- list_buy_round's, shared with buy_direct_gift. Its codes come back as this function's.
  begin
    select l.round_id, l.lock into v_round, v_lock
      from concierge.list_buy_round(p_user_id, p_person_id, p_occasion_id, p_round, p_now) l;
  exception when sqlstate 'P0001' then
    if sqlerrm not like 'list_buy_round: %' then
      raise;
    end if;
    raise exception 'buy_list_gift: %', substr(sqlerrm, length('list_buy_round: ') + 1) using errcode = 'P0001';
  end;

  -- Already on one of this buyer's live orders, in any round (order_is_given, as the
  -- approval counts it): a second tap after the first was placed.
  if exists (select 1 from concierge.gift_ideas i
               join concierge.orders o2 on o2.idea_id = i.id
              where i.user_id = p_user_id and i.list_item_id = p_list_item_id
                and concierge.order_is_given(o2.status, o2.resolved))
     -- New: or the same product bought for this person, in progress or for this round, however
     -- it was bought (T111).
     or (q.retailer_product_id is not null
         and concierge.product_given(p_user_id, p_person_id, v_round, q.retailer, q.retailer_product_id)) then
    raise exception 'buy_list_gift: already_bought' using errcode = 'P0001';
  end if;

  -- The round's own idea for this gift (one per round), re-priced from today's quote,
  -- or a new one. A selected one was bought or is being fixed (T81's once rule).
  select * into v_idea from concierge.gift_ideas
   where round_id = v_round and list_item_id = p_list_item_id for update; -- New: v_round.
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
      p_user_id, p_person_id, v_round, 'list', p_list_item_id, -- New: v_round.
      q.image_url, 'proposed', q.title, q.retailer, q.product_url,
      q.retailer_product_id, q.offer_id, q.seller_name, q.first_party, q.price_cents, coalesce(q.est_shipping_cents, 0),
      coalesce(q.est_tax_cents, 0), q.est_total_cents, q.handling_days_max, q.delivery_days_min, q.delivery_days_max,
      q.arrive_by, q.reason, coalesce(q.over_budget, false),
      (select coalesce(max(i.rank), 0) + 1 from concierge.gift_ideas i where i.round_id = v_round), -- New: v_round.
      q.goods_cents)
    returning * into v_idea;
  end if;

  -- The approval's own refusals come back as this function's codes. The checks above
  -- already rule out its round, lease and deadline refusals; any other message is a bug
  -- and is raised as it is.
  begin
    select * into v_order
      from concierge.approve_round_orders(v_round, p_user_id, v_lock, -- New: v_round.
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
  return jsonb_build_object('round_id', v_round, 'lock', v_lock, 'order_id', v_order.id); -- New: v_round.
end;
$$;

-- ─── buy_direct_gift: Buy now's one transaction for an AI idea or a saved gift ─
-- As buy_list_gift, with a source in place of a list gift. p_idea: today's quote for the
-- gift, as save_ideas takes an idea. p_order: an approve_round element without idea_id.
-- p_round: planRoundStart's dates for the occasion. Returns {"round_id", "lock",
-- "order_id"}; the app places the order under that lease and gives it back.
-- Refusals, each raised as P0001 'buy_direct_gift: <code>': off, check, unsupported,
-- changed, not_yours, gone, on_list, bad_dates, busy, arrived, closed, generating, wallet,
-- past_ship_by, already_bought, price_changed, and the approval's own (replaced,
-- address_changed, fees_changed, connect_off, no_card).
-- Locks: the check, then the round, then the account.
create function concierge.buy_direct_gift(p_user_id uuid, p_person_id uuid, p_occasion_id uuid, p_source text,
                                          p_source_id uuid, p_check_id uuid, p_idea jsonb, p_order jsonb, p_round jsonb,
                                          p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c concierge.list_buy_checks;
  v_minutes integer := concierge.setting_int('list_buy_check_minutes');
  q concierge.gift_ideas := jsonb_populate_record(null::concierge.gift_ideas, p_idea);
  v_owner uuid;
  v_person uuid;
  v_src_retailer text;
  v_src_product text;
  v_round uuid;
  v_lock timestamptz;
  v_idea concierge.gift_ideas;
  v_order concierge.orders;
  v_code text;
begin
  -- Its own switch, and the list buy's, which covers every Buy.
  if concierge.setting_int('list_buy_enabled') is distinct from 1
     or concierge.setting_int('direct_buy_enabled') is distinct from 1 then
    raise exception 'buy_direct_gift: off' using errcode = 'P0001';
  end if;
  if v_minutes is null then
    raise exception 'list_buy_check_minutes is missing' using errcode = '22023';
  end if;

  -- The check Buy now just used (use_direct_buy_check), for this buyer and gift, not yet
  -- bought with or reissued. M and the product come from it, never from the app.
  select * into c from concierge.list_buy_checks where id = p_check_id for update;
  if not found or p_source not in ('idea', 'saved') or c.user_id is distinct from p_user_id
     or c.source is distinct from p_source or c.source_id is distinct from p_source_id
     or c.used_at is null or c.used_at < now() - make_interval(mins => v_minutes) or c.shown_max_cents is null
     or c.bought_at is not null or c.reissued_at is not null then
    raise exception 'buy_direct_gift: check' using errcode = 'P0001';
  end if;
  -- Priced live only, at Buy and at Buy now: a store Zinc can only check gives no product
  -- id, its price would be one nobody looked up, and the product id is the only key against
  -- buying the same gift twice (T111, owner decision A).
  if q.retailer_product_id is null or c.retailer_product_id is null then
    raise exception 'buy_direct_gift: unsupported' using errcode = 'P0001';
  end if;
  -- Today's quote must be for the product the Buy page showed: the same store and product id.
  if q.retailer is distinct from c.retailer or q.retailer_product_id is distinct from c.retailer_product_id then
    raise exception 'buy_direct_gift: changed' using errcode = 'P0001';
  end if;

  -- The buyer's own person and one of that person's occasions, switched on.
  perform 1 from public.people p where p.id = p_person_id and p.user_id = p_user_id and p.deleted_at is null;
  if not found then
    raise exception 'buy_direct_gift: not_yours' using errcode = 'P0001';
  end if;
  perform 1 from concierge.occasions
   where id = p_occasion_id and person_id = p_person_id and user_id = p_user_id and enabled and deleted_at is null;
  if not found then
    raise exception 'buy_direct_gift: not_yours' using errcode = 'P0001';
  end if;
  -- The gift is still there, and is this buyer's for this person: an AI idea on Gift ideas
  -- (no round: a round's ideas go through the round approval; still on offer, not rejected),
  -- or a saved gift. An idea run replaces the AI ideas, and a saved gift can be removed,
  -- between Buy and Buy now.
  if p_source = 'idea' then
    select i.user_id, i.person_id, i.retailer, i.retailer_product_id into v_owner, v_person, v_src_retailer, v_src_product
      from concierge.gift_ideas i
     where i.id = p_source_id and i.round_id is null and i.source = 'generated' and i.status = 'proposed';
  else
    select g.user_id, g.person_id, null, g.retailer_product_id into v_owner, v_person, v_src_retailer, v_src_product
      from concierge.saved_gifts g where g.id = p_source_id;
  end if;
  if not found then
    raise exception 'buy_direct_gift: gone' using errcode = 'P0001';
  end if;
  if v_owner is distinct from p_user_id or v_person is distinct from p_person_id then
    raise exception 'buy_direct_gift: not_yours' using errcode = 'P0001';
  end if;
  -- And the product bought is that gift: an AI idea's own store (case-blind; one saved
  -- without a store is Amazon's) and product id; a saved gift's product id when it has one
  -- (a saved gift keeps no store, and one saved without an ASIN takes it from its link).
  if (p_source = 'idea'
      and (v_src_product is distinct from q.retailer_product_id
           or lower(coalesce(v_src_retailer, 'amazon')) <> lower(q.retailer)))
     or (p_source = 'saved' and v_src_product is not null and v_src_product is distinct from q.retailer_product_id) then
    raise exception 'buy_direct_gift: changed' using errcode = 'P0001';
  end if;
  -- A gift on the list the person is linked to is bought as that list gift, so it's claimed
  -- (the app turns it into the list buy; this is the backstop, read through lists, T19).
  if lists.shared_item_matching(p_person_id, q.product_url,
                                case when lower(q.retailer) = 'amazon' then q.retailer_product_id end) is not null then
    raise exception 'buy_direct_gift: on_list' using errcode = 'P0001';
  end if;

  -- The dates, this year's round, its locks and refusals, and the lease.
  begin
    select l.round_id, l.lock into v_round, v_lock
      from concierge.list_buy_round(p_user_id, p_person_id, p_occasion_id, p_round, p_now) l;
  exception when sqlstate 'P0001' then
    if sqlerrm not like 'list_buy_round: %' then
      raise;
    end if;
    raise exception 'buy_direct_gift: %', substr(sqlerrm, length('list_buy_round: ') + 1) using errcode = 'P0001';
  end;

  -- The same product bought for this person, in progress or given for this round, however it
  -- was bought: two tabs, or the same product from Gift ideas and Saved gifts. The account lock
  -- list_buy_round took makes two buys for different occasions take turns, so the second
  -- sees the first.
  if concierge.product_given(p_user_id, p_person_id, v_round, q.retailer, q.retailer_product_id) then
    raise exception 'buy_direct_gift: already_bought' using errcode = 'P0001';
  end if;

  -- A new direct idea on the round, from today's quote: no list gift, no reason.
  insert into concierge.gift_ideas (
    user_id, person_id, round_id, source, list_item_id, image_url, status, title, retailer, product_url,
    retailer_product_id, offer_id, seller_name, first_party, price_cents, est_shipping_cents, est_tax_cents,
    est_total_cents, handling_days_max, delivery_days_min, delivery_days_max, arrive_by, reason, over_budget, rank,
    goods_cents)
  values (
    p_user_id, p_person_id, v_round, 'direct', null, q.image_url, 'proposed', q.title, q.retailer, q.product_url,
    q.retailer_product_id, q.offer_id, q.seller_name, q.first_party, q.price_cents, coalesce(q.est_shipping_cents, 0),
    coalesce(q.est_tax_cents, 0), q.est_total_cents, q.handling_days_max, q.delivery_days_min, q.delivery_days_max,
    q.arrive_by, null, coalesce(q.over_budget, false),
    (select coalesce(max(i.rank), 0) + 1 from concierge.gift_ideas i where i.round_id = v_round),
    q.goods_cents)
  returning * into v_idea;

  -- The approval's own refusals come back as this function's codes, as buy_list_gift's.
  begin
    select * into v_order
      from concierge.approve_round_orders(v_round, p_user_id, v_lock,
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
    raise exception 'buy_direct_gift: %', v_code using errcode = 'P0001';
  end;

  -- Never more than the Buy page showed.
  if v_order.max_charge_cents is null or v_order.max_charge_cents > c.shown_max_cents then
    raise exception 'buy_direct_gift: price_changed' using errcode = 'P0001';
  end if;

  update concierge.list_buy_checks set bought_at = now() where id = c.id;
  return jsonb_build_object('round_id', v_round, 'lock', v_lock, 'order_id', v_order.id);
end;
$$;

-- ─── grants ───────────────────────────────────────────────────────────────────
-- Server only.
revoke all on function concierge.take_direct_buy_check(uuid, text, uuid) from public, anon, authenticated;
grant execute on function concierge.take_direct_buy_check(uuid, text, uuid) to service_role;
revoke all on function concierge.use_direct_buy_check(uuid, text, uuid, uuid) from public, anon, authenticated;
grant execute on function concierge.use_direct_buy_check(uuid, text, uuid, uuid) to service_role;
revoke all on function concierge.buy_direct_gift(uuid, uuid, uuid, text, uuid, uuid, jsonb, jsonb, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function concierge.buy_direct_gift(uuid, uuid, uuid, text, uuid, uuid, jsonb, jsonb, jsonb, timestamptz)
  to service_role;
