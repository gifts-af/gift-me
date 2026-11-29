-- The concierge open to everyone, with a saved card as the commitment. Access and paid
-- features are worked out, not stored: a new account has no accounts row until it saves
-- something, and the off switch (concierge_open) takes effect at once.
--
-- has_concierge_access: concierge_open is 1, or the account's own flag, or a saved card,
--   so switching the concierge off never strands anyone with a card.
-- has_paid_features: the admin flag, or a saved card while paying by card. Neither
--   connect_enabled nor concierge_open is in it: pausing card payments already stops buying,
--   and folding them in would make held gifts read "not allowed" during a pause.
-- Both read the card column, which signed-in users can't, so both become security definer.
-- Each answers false when a signed-in (or anonymous) request asks about someone other than
-- itself, so nobody can learn whether another user has a card; the server, the tick and
-- database functions running with no JWT get the real answer.
--
-- A missing accounts row now pays by card (the column's default since card launch step 2)
-- in approve_round and replace_failed_order, copied from 20261130120000_card_payments.sql;
-- only the line marked New in each differs. Storage caps follow the card instead of access, which
-- everyone has once open. Same signatures, so create or replace keeps every grant.
-- Expand-only (E7). Turning it off: concierge_open 0.

insert into concierge.app_settings (key, value, description) values
  ('concierge_open', '0', 'Switch for opening the concierge to everyone: 1 open, 0 closed. Closed, access is the account''s own flag or a saved card.'),
  ('storage_files_per_paid_account', '500', 'Most files an account with paid features from a saved card may keep in each of the person-photos and captures buckets. Admin-flag accounts have no cap.');

update concierge.app_settings
   set description = 'Most files an account without paid features may keep in each of the person-photos and captures buckets.'
 where key = 'storage_files_per_account';

-- ─── has_concierge_access ──────────────────────────────────────────────────────
create or replace function concierge.has_concierge_access(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    -- A signed-in or anonymous request may ask only about itself.
    not (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') in ('authenticated', 'anon')
         and (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub') is distinct from p_user_id::text)
    and (
      -- A missing setting reads as closed.
      coalesce(concierge.setting_int('concierge_open') = 1, false)
      or coalesce((select a.concierge_access or a.stripe_payment_method_id is not null
                     from concierge.accounts a where a.user_id = p_user_id), false)
    );
$$;

-- ─── has_paid_features ─────────────────────────────────────────────────────────
-- No accounts row means no card, so no paid features; a row's funding_mode is never null.
create or replace function concierge.has_paid_features(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    -- A signed-in or anonymous request may ask only about itself.
    not (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') in ('authenticated', 'anon')
         and (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub') is distinct from p_user_id::text)
    and coalesce((select a.paid_features or (a.funding_mode = 'connect' and a.stripe_payment_method_id is not null)
                    from concierge.accounts a where a.user_id = p_user_id), false);
$$;

-- ─── may_store_file ────────────────────────────────────────────────────────────
-- As 20261129110000_storage_limits.sql, except the cap follows paid features, not access:
-- storage_files_per_account without them, storage_files_per_paid_account with a card, and
-- none for the admin flag. Captures are never pruned, so everyone else keeps a cap. A
-- missing setting still says no.
create or replace function concierge.may_store_file(p_bucket text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(current_setting('storage.operation', true), '') not like '%object.sign_upload_url'
    and (
      coalesce((select a.paid_features from concierge.accounts a where a.user_id = auth.uid()), false)
      or coalesce(
        (select count(*) from storage.objects o
          where o.bucket_id = p_bucket
            and o.name collate "C" >= auth.uid()::text || '/'
            and o.name collate "C" < auth.uid()::text || '0')
        < case when concierge.has_paid_features(auth.uid())
               then concierge.setting_int('storage_files_per_paid_account')
               else concierge.setting_int('storage_files_per_account') end,
        false
      )
    );
$$;

-- ─── turn_off_concierge_access ─────────────────────────────────────────────────
-- As 20261128110000_concierge_access.sql, except paid features are worked out, so a saved
-- card keeps access on too.
create or replace function concierge.turn_off_concierge_access(p_user_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_account concierge.accounts;
begin
  select * into v_account from concierge.accounts where user_id = p_user_id for update;
  if not found then
    return;
  end if;

  if concierge.has_paid_features(p_user_id) or v_account.zinc_api_key_secret_id is not null then -- New.
    raise exception 'This account has paid features or a Zinc key, so access stays on';
  end if;
  if exists (
    select 1 from concierge.gift_rounds r
    where r.user_id = p_user_id and r.status not in ('complete', 'skipped')
  ) then
    raise exception 'This account has a gift round in progress, so access stays on';
  end if;

  update concierge.accounts set concierge_access = false, access_requested_at = null
  where user_id = p_user_id;
end;
$$;

-- ─── approve_round ─────────────────────────────────────────────────────────────
create or replace function concierge.approve_round(p_round_id uuid, p_user_id uuid, p_lock timestamptz, p_orders jsonb)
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
  -- from the caller. No account row pays by card, as a new row would.
  select * into a from concierge.accounts where user_id = p_user_id for update;
  v_mode := coalesce(a.funding_mode, 'connect'); -- New.
  if r.locked_until is distinct from p_lock then
    raise exception 'approve_round: lease not held' using errcode = 'P0001';
  end if;
  if r.status <> 'awaiting_approval' or r.closed_at is not null then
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
  -- A card buyer needs card payments on, a saved card and a phone, and the
  -- fees the buyer was shown must still be today's.
  if v_mode = 'connect' then
    perform concierge.check_card_order(a, p_orders, 'approve_round');
  end if;
  if exists (select 1 from concierge.orders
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
                                  max_charge_cents, payment_method_id)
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
            case when v_mode = 'connect' then a.stripe_payment_method_id end)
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

-- ─── replace_failed_order ──────────────────────────────────────────────────────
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
  -- Who pays, from the account under its lock, as approve_round: no row pays by card.
  select * into a from concierge.accounts where user_id = p_user_id for update;
  v_mode := coalesce(a.funding_mode, 'connect'); -- New.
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

  -- A card buyer's replacement passes the same card checks as approving.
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
                                max_charge_cents, payment_method_id)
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
          -- Today's fees (as checked) and card, as approve_round.
          case when v_mode = 'connect' then (p_order ->> 'margin_cents')::integer end,
          case when v_mode = 'connect' then (p_order ->> 'zinc_fee_cents')::integer end,
          case when v_mode = 'connect' then (p_order ->> 'card_fee_bps')::integer end,
          case when v_mode = 'connect' then (p_order ->> 'card_fee_fixed_cents')::integer end,
          case when v_mode = 'connect' then concierge.card_charge_cents((p_order ->> 'max_price_cents')::integer, (p_order ->> 'margin_cents')::integer, (p_order ->> 'zinc_fee_cents')::integer,
                                                        (p_order ->> 'card_fee_bps')::integer, (p_order ->> 'card_fee_fixed_cents')::integer) end,
          case when v_mode = 'connect' then a.stripe_payment_method_id end)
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
