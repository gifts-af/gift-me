-- The Zinc wallet payment path is gone (owner, 2026-12-05; revises planning 59 (6) and 66).
-- Every buyer pays by card through Zinc Connect, so the database now only takes card orders.
--
-- What this removes:
-- - The wallet branches of every function that buys, places, settles or re-prices a gift
--   (redefined below with the same signatures, so create or replace keeps their grants and
--   the deployed app, or a Vercel rollback of it, still calls them the same way).
-- - The functions only the wallet used: connecting a buyer's own Zinc account
--   (zinc_store_secrets, zinc_secret_by_webhook, zinc_forget, zinc_claim_poll,
--   zinc_drop_attempt, zinc_release_poll), the balance warnings (lookahead_rounds,
--   set_seen_balance, set_emailed_balance), the one-off moves to card
--   (switch_user_to_card, switch_account_to_card, switch_everyone_to_card), and
--   reapprove_order, unused since replace_failed_order (T81).
-- - The wallet's settings: funding_lookahead_days, funding_topup_suggest_cents,
--   zinc_topup_fee_bps, zinc_topup_fee_fixed_cents, and zinc_poll_claim_seconds (zinc_claim_poll's).
-- - A new idea's total no longer carries Zinc's wallet order fee: est_total_cents is the
--   goods (price, shipping and tax), and the card charge is worked out from those.
--
-- What it keeps, and why:
-- - funding_mode on accounts and orders, with 'zinc_wallet' still allowed by their checks:
--   prod has 3 old wallet orders (1 delivered, 2 failed and resolved), and the payments
--   list, the round screens and a gift's status still read them.
-- - The wallet-only columns (accounts.zinc_*, auto_topup_on, gift_rounds.seen_/
--   emailed_balance_cents), the zinc_connect_attempts table, the zinc_secrets function, the
--   secret clean-up on account deletion, and the zinc_order_fee_cents setting: the app on
--   prod today reads them for card buyers too, so dropping them now would break a rollback
--   (E7). A later contract migration removes them once this code has been live a while.
-- - The 'funds' hold and attention reasons stay valid values, so an old row still reads.
--
-- Why it's safe on prod (checked 2026-12-05): all 9 accounts pay by card, none has a Zinc
-- account connected, and no wallet order is open. New rows are card-only from here: the
-- accounts check is validated (every row passes). Orders get a trigger, not a check: a NOT
-- VALID check still applies to every new row version, so any update to the 3 old wallet
-- orders (the daily tracking-number prune, an admin fix, erasing an account) would fail. The
-- trigger refuses a wallet order when it's inserted or its funding_mode is changed, and lets
-- any other update to an old one through.

set lock_timeout = '5s';

alter table concierge.accounts add constraint accounts_card_only check (funding_mode = 'connect');

create function concierge.orders_card_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.funding_mode <> 'connect' then
    raise exception 'orders: card only' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function concierge.orders_card_only() from public, anon, authenticated;

create trigger orders_card_only before insert or update of funding_mode on concierge.orders
  for each row execute function concierge.orders_card_only();

alter table concierge.orders alter column funding_mode set default 'connect';

drop function concierge.zinc_store_secrets(uuid, text, text, uuid, text);
drop function concierge.zinc_secret_by_webhook(uuid);
drop function concierge.zinc_forget(uuid);
drop function concierge.zinc_claim_poll(uuid, timestamptz);
drop function concierge.zinc_drop_attempt(uuid);
drop function concierge.zinc_release_poll(uuid, text, integer);
drop function concierge.lookahead_rounds(uuid, date);
drop function concierge.set_seen_balance(uuid, integer);
drop function concierge.set_emailed_balance(uuid, integer);
drop function concierge.switch_user_to_card(uuid);
drop function concierge.switch_account_to_card(text);
drop function concierge.switch_everyone_to_card();
drop function concierge.reapprove_order(uuid, uuid, timestamptz, uuid, integer);

delete from concierge.app_settings
 where key in ('funding_lookahead_days', 'funding_topup_suggest_cents', 'zinc_topup_fee_bps', 'zinc_topup_fee_fixed_cents',
               'zinc_poll_claim_seconds');

-- ─── The functions below are today's definitions with their wallet branches taken out ───

create or replace function concierge.has_paid_features(p_user_id uuid)
  returns boolean
  language sql
  stable security definer
  set search_path = ''
as $function$
  select
    -- A signed-in or anonymous request may ask only about itself.
    not (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') in ('authenticated', 'anon')
         and (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub') is distinct from p_user_id::text)
    -- Paid features: let in by flag, or a saved card.
    and coalesce((select a.paid_features or a.stripe_payment_method_id is not null
                    from concierge.accounts a where a.user_id = p_user_id), false);
$function$
;

create or replace function concierge.gate_held_orders(p_round_id uuid, p_reason text)
  returns concierge.round_status
  language plpgsql
  security definer
  set search_path = ''
as $function$
begin
  if p_reason is null or p_reason not in ('paused', 'not_allowed', 'setup') then
    raise exception 'gate_held_orders takes paused, not_allowed or setup' using errcode = '22023';
  end if;
  perform 1 from concierge.gift_rounds where id = p_round_id for update;
  if not found then
    return null;
  end if;
  update concierge.orders
     set hold_reason = p_reason
   where round_id = p_round_id and status = 'held'
     and (array_position(array['address', 'setup', 'funds', 'not_allowed', 'paused', 'retry'], hold_reason)
            > array_position(array['address', 'setup', 'funds', 'not_allowed', 'paused', 'retry'], p_reason)
          -- A paused order reads paused whatever it waited on, so nobody is
          -- asked to fix something while buying is off.
          or p_reason = 'paused');
  return concierge.reconcile_round(p_round_id);
end;
$function$
;

create or replace function concierge.fail_order_row(p_order concierge.orders, p_failure_type text)
  returns void
  language plpgsql
  security definer
  set search_path = ''
as $function$
declare
  v_new uuid;
  -- A shared address Zinc rejected ends the order. Only its owner could fix it,
  -- so there's no replacement waiting on the buyer (T61).
  v_type text := case when p_failure_type = 'invalid_shipping_address' and p_order.address_source = 'shared'
                      then 'address_rejected'
                      -- A card the bank refused ends the order with nothing bought.
                      when p_failure_type = 'card_declined' then 'card_needed'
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
  if p_failure_type = 'card_declined' then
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
                                  list_buy, fee_part_ai_cents, fee_part_running_cents) -- The parts it was charged.
    values (p_order.user_id, p_order.round_id, p_order.idea_id, p_order.provider, p_order.funding_mode, p_order.max_price_cents,
            p_order.is_gift, p_order.gift_message, p_order.fee_cents, 'held', 'address', p_order.ship_to, p_order.ship_city,
            p_order.ship_state, p_order.address_source,
            p_order.address_owner_id, p_order.margin_cents, p_order.zinc_fee_cents, p_order.card_fee_bps,
            p_order.card_fee_fixed_cents, p_order.max_charge_cents, p_order.payment_method_id,
            p_order.list_buy, p_order.fee_part_ai_cents, p_order.fee_part_running_cents)
    returning id into v_new;
    -- No address snapshot: begin_placing needs a fresh, valid one before it sends.
  end if;
end;
$function$
;

create or replace function concierge.record_outcomes(p_round_id uuid, p_results jsonb)
  returns concierge.round_status
  language plpgsql
  security definer
  set search_path = ''
as $function$
declare
  v_el jsonb;
  v_order concierge.orders;
  v_closed boolean;
begin
  select closed_at is not null into v_closed from concierge.gift_rounds where id = p_round_id for update;
  if not found then
    return null;
  end if;

  -- declines first, so a sibling left unsent sees the card already cleared.
  for v_el in select e from jsonb_array_elements(p_results) e
               order by (e ->> 'failure_type') is not distinct from 'card_declined' desc loop
    select * into v_order from concierge.orders
     where id = (v_el ->> 'order_id')::uuid and round_id = p_round_id and status = 'placing'
       for update;
    continue when not found;

    case v_el ->> 'outcome'
      when 'sent' then
        update concierge.orders
           set provider_order_id = coalesce(v_el ->> 'provider_order_id', provider_order_id)
         where id = v_order.id;
      when 'insufficient', 'unsent' then
        if v_closed then
          -- Nothing was bought, and the round was cancelled or closed meanwhile:
          -- the order is never held again.
          update concierge.orders set status = 'cancelled', failure_type = 'round_closed' where id = v_order.id;
          continue;
        end if;
        -- A card order is never held for funds. A 402 is the app's mistake, so the
        -- order ends with nothing bought rather than undoing the rest of the batch.
        if v_el ->> 'outcome' = 'insufficient' then
          perform concierge.fail_order_row(v_order, 'failed');
          continue;
        end if;
        -- An unsent order whose card is no longer the saved one is never sent on it.
        if v_order.payment_method_id is distinct from
           (select a.stripe_payment_method_id from concierge.accounts a where a.user_id = v_order.user_id) then
          perform concierge.fail_order_row(v_order, 'card_needed');
          continue;
        end if;
        -- Never POSTed, so it keeps its key.
        update concierge.orders set status = 'held', hold_reason = 'retry' where id = v_order.id;
      -- Our own Zinc account refused the order (an account code). It's held paused for the
      -- owner, with a fresh key: the refusal created nothing at Zinc, and Zinc could answer a
      -- retry on the old key with its stored refusal once the account is fixed.
      when 'paused' then
        if v_closed then
          update concierge.orders set status = 'cancelled', failure_type = 'round_closed' where id = v_order.id;
          continue;
        end if;
        update concierge.orders
           set status = 'held', hold_reason = 'paused', idempotency_key = gen_random_uuid()
         where id = v_order.id;
      when 'rejected' then
        perform concierge.fail_order_row(v_order, coalesce(v_el ->> 'failure_type', 'failed'));
      when 'unknown' then
        null; -- Timed out: it may exist at Zinc. Stays placing until the sweep looks it up.
      else
        raise exception 'Unknown outcome %', v_el ->> 'outcome' using errcode = '22023';
    end case;
  end loop;

  return concierge.reconcile_round(p_round_id);
end;
$function$
;

create or replace function concierge.begin_placing(p_round_id uuid, p_lock timestamp with time zone, p_today date, p_orders jsonb)
  returns SETOF concierge.orders
  language plpgsql
  security definer
  set search_path = ''
as $function$
declare
  r concierge.gift_rounds;
  a concierge.accounts;
  v_gate text;
  v_el jsonb;
  v_owner uuid;
begin
  select * into r from concierge.gift_rounds where id = p_round_id for update;
  if not found then
    return;
  end if;
  select * into a from concierge.accounts where user_id = r.user_id for update;

  if r.locked_until is distinct from p_lock
     or r.status <> 'needs_attention'
     or r.attention_reason is null
     or r.attention_reason not in ('setup', 'address', 'paused', 'not_allowed', 'retry')
     or not exists (select 1 from concierge.orders where round_id = p_round_id and status = 'held')
     or exists (select 1 from public.people where id = r.person_id and deleted_at is not null)
     or not exists (select 1 from concierge.occasions where id = r.occasion_id and enabled and deleted_at is null)
     or not (p_today < r.ship_by_deadline)
     or r.closed_at is not null then
    return;
  end if;

  -- The caller must name exactly the held orders, each with a cap, and every
  -- one must end up with an address snapshot.
  if jsonb_typeof(p_orders) <> 'array'
     or (select count(distinct e ->> 'id') from jsonb_array_elements(p_orders) e) <> jsonb_array_length(p_orders)
     or exists (select 1 from jsonb_array_elements(p_orders) e
                 where (e ->> 'max_price_cents') is null
                    or not exists (select 1 from concierge.orders o
                                    where o.id = (e ->> 'id')::uuid and o.round_id = p_round_id and o.status = 'held'))
     or exists (select 1 from concierge.orders o
                 where o.round_id = p_round_id and o.status = 'held'
                   and not exists (select 1 from jsonb_array_elements(p_orders) e where (e ->> 'id')::uuid = o.id))
     or exists (select 1 from jsonb_array_elements(p_orders) e
                 where jsonb_typeof(e -> 'address') is distinct from 'object'
                   and not exists (select 1 from concierge.order_addresses x where x.order_id = (e ->> 'id')::uuid)) then
    return;
  end if;

  -- A shared order ships only to the owner it was approved for, while the
  -- person still links to them (T88). Checked under the round lock, before any
  -- write, so a relink after the app's own check can't slip through; the app then
  -- ends the order as address_withdrawn. A null (missing or deleted) owner never
  -- matches. Older callers send no owner: a stored shared order is checked
  -- against the one it stored.
  v_owner := (select l.owner_id from lists.active_link(r.person_id) l);
  if exists (select 1
               from jsonb_array_elements(p_orders) e
               join concierge.orders o on o.id = (e ->> 'id')::uuid
              where (o.address_source = 'shared'
                     and (o.address_owner_id is null
                          or o.address_owner_id is distinct from v_owner
                          or (jsonb_typeof(e -> 'address') = 'object'
                              and ((e ->> 'address_source') is distinct from 'shared'
                                   or (e ? 'address_owner_id'
                                       and (e ->> 'address_owner_id') is distinct from o.address_owner_id::text)))))
                 -- Any other order may turn out to ship to a shared address read
                 -- fresh, from the owner the person links to now. Older callers
                 -- send no owner key; they get the current link's owner below, so
                 -- rolling the app back still places these. That leaves a relink
                 -- between their read and this call unseen, but only while the
                 -- older code runs: newer callers always send the key.
                 or (o.address_source is distinct from 'shared'
                     and jsonb_typeof(e -> 'address') = 'object'
                     and e ->> 'address_source' = 'shared'
                     and (v_owner is null
                          or (e ? 'address_owner_id'
                              and ((e ->> 'address_owner_id') is null
                                   or (e ->> 'address_owner_id') is distinct from v_owner::text))))) then
    return;
  end if;

  -- Gates, in order: the kill switch, card payments' own switch, the order's card, paid
  -- features, then setup.
  if coalesce(concierge.setting_int('zinc_ordering_enabled'), 0) <> 1 then
    v_gate := 'paused';
  elsif coalesce(concierge.setting_int('connect_enabled'), 0) <> 1 then
    v_gate := 'paused';
  -- The order's card before paid features. Removing the card also ends paid features, so
  -- checked the other way round the gift would sit held as not_allowed.
  elsif exists (select 1 from concierge.orders o
                 where o.round_id = p_round_id and o.status = 'held'
                   and o.payment_method_id is distinct from a.stripe_payment_method_id) then
    v_gate := 'card_needed';
  elsif not concierge.has_paid_features(r.user_id) then
    v_gate := 'not_allowed';
  elsif a.user_id is null or a.buyer_phone is null then
    v_gate := 'setup';
  end if;
  if v_gate = 'paused' then
    -- A paused order reads paused whatever it waited on (gate_held_orders).
    update concierge.orders set hold_reason = 'paused' where round_id = p_round_id and status = 'held';
    perform concierge.reconcile_round(p_round_id);
    return;
  end if;
  -- A card order is only sent on the card it was approved with. One whose card was
  -- removed, declined or replaced ends as card_needed, and the buyer taps Buy again;
  -- the rest of the round places on a later try.
  if v_gate = 'card_needed' then
    perform concierge.fail_order_row(o, 'card_needed')
       from concierge.orders o
      where o.round_id = p_round_id and o.status = 'held'
        and o.payment_method_id is distinct from a.stripe_payment_method_id;
    perform concierge.reconcile_round(p_round_id);
    return;
  end if;
  if v_gate is not null then
    -- Only a reason the gate outranks is replaced: an address or funds hold
    -- keeps telling the buyer what to fix (reconcile's hold order).
    update concierge.orders
       set hold_reason = v_gate
     where round_id = p_round_id and status = 'held'
       and array_position(array['address', 'setup', 'funds', 'not_allowed', 'paused', 'retry'], hold_reason)
         > array_position(array['address', 'setup', 'funds', 'not_allowed', 'paused', 'retry'], v_gate);
    perform concierge.reconcile_round(p_round_id);
    return;
  end if;


  for v_el in select * from jsonb_array_elements(p_orders) loop
    if jsonb_typeof(v_el -> 'address') = 'object' then
      insert into concierge.order_addresses (order_id, user_id, recipient_first_name, recipient_last_name, address_line1,
                                             address_line2, city, state, zip, country, phone)
      values ((v_el ->> 'id')::uuid, r.user_id, v_el -> 'address' ->> 'recipient_first_name',
              v_el -> 'address' ->> 'recipient_last_name', v_el -> 'address' ->> 'address_line1',
              v_el -> 'address' ->> 'address_line2', v_el -> 'address' ->> 'city', v_el -> 'address' ->> 'state',
              v_el -> 'address' ->> 'zip', v_el -> 'address' ->> 'country', v_el -> 'address' ->> 'phone')
      on conflict (order_id) do update
        set recipient_first_name = excluded.recipient_first_name, recipient_last_name = excluded.recipient_last_name,
            address_line1 = excluded.address_line1, address_line2 = excluded.address_line2, city = excluded.city,
            state = excluded.state, zip = excluded.zip, country = excluded.country, phone = excluded.phone;
      -- What it's about to ship to, in the same write as the address. A
      -- stored shared order keeps its source and owner; any other records the
      -- owner of a shared address read fresh (checked above), or the current
      -- link's when an older caller sends none.
      update concierge.orders
         set ship_city = v_el -> 'address' ->> 'city', ship_state = v_el -> 'address' ->> 'state',
             address_source = case when address_source = 'shared' then address_source
                                   else coalesce(v_el ->> 'address_source', address_source) end,
             address_owner_id = case when address_source = 'shared' then address_owner_id
                                     when v_el ->> 'address_source' = 'shared'
                                       then coalesce((v_el ->> 'address_owner_id')::uuid, v_owner) end
       where id = (v_el ->> 'id')::uuid;
    end if;
    update concierge.orders
       set max_price_cents = least(max_price_cents, (v_el ->> 'max_price_cents')::integer),
           status = 'placing',
           hold_reason = null
     where id = (v_el ->> 'id')::uuid and round_id = p_round_id and status = 'held';
    -- A lower cap lowers a card order's maximum charge and fee with it, from its saved fees.
    update concierge.orders
       set max_charge_cents = concierge.card_charge_cents(max_price_cents, margin_cents, zinc_fee_cents,
                                                          card_fee_bps, card_fee_fixed_cents),
           fee_cents = concierge.card_charge_cents(max_price_cents, margin_cents, zinc_fee_cents,
                                                   card_fee_bps, card_fee_fixed_cents) - max_price_cents
     where id = (v_el ->> 'id')::uuid and round_id = p_round_id and status = 'placing';
  end loop;

  perform concierge.reconcile_round(p_round_id);
  return query
    select * from concierge.orders
     where id in (select (e ->> 'id')::uuid from jsonb_array_elements(p_orders) e) and status = 'placing';
end;
$function$
;

create or replace function concierge.settle_order(p_user_id uuid, p_order_id uuid, p_status text, p_failure_type text, p_price jsonb)
  returns concierge.round_status
  language plpgsql
  security definer
  set search_path = ''
as $function$
declare
  v_round uuid;
  v_order concierge.orders;
  v_price jsonb := coalesce(p_price, '{}'::jsonb);
  v_placed concierge.orders;
  v_final integer;
  v_estimated boolean;
  v_excluded boolean;
begin
  if p_status not in ('placed', 'failed') then
    raise exception 'Unknown order status %', p_status using errcode = '22023';
  end if;
  select round_id into v_round from concierge.orders where id = p_order_id and user_id = p_user_id;
  if v_round is null then
    return null;
  end if;
  perform 1 from concierge.gift_rounds where id = v_round for update;

  select * into v_order from concierge.orders
   where id = p_order_id and user_id = p_user_id and status in ('placing', 'unconfirmed')
     for update;
  if found then
    if p_status = 'placed' then
      update concierge.orders
         set status = 'placed',
             -- When Zinc placed it, kept from the first time it was set.
             placed_at = coalesce(placed_at, now()),
             subtotal_cents = coalesce((v_price ->> 'subtotal_cents')::integer, subtotal_cents),
             shipping_cents = coalesce((v_price ->> 'shipping_cents')::integer, shipping_cents),
             tax_cents = coalesce((v_price ->> 'tax_cents')::integer, tax_cents),
             total_cents = coalesce((v_price ->> 'total_cents')::integer, total_cents),
             provider_order_id = coalesce(v_price ->> 'provider_order_id', provider_order_id),
             merchant_order_id = coalesce(v_price ->> 'merchant_order_id', merchant_order_id)
       where id = p_order_id
      returning * into v_placed;
      -- The order records what the card was charged, and the fee is that
      -- minus the goods. Without Zinc's figure, it's worked out from the saved
      -- fees. With no goods total at all, the fee stays at the approved cap.
      -- Zinc's fee and the card fee are each counted once per order (the unique index),
      -- whichever of the webhook and the sweep settles it first; nothing while cost
      -- tracking is off. Above the approved maximum, the app alerts (it reads both).
      -- Only an order open to settle gets here, and every open order is a card order.
      if v_placed.total_cents is not null then
        v_final := (v_price ->> 'final_charge_cents')::integer;
        v_estimated := v_final is null;
        v_final := coalesce(v_final, concierge.card_charge_cents(v_placed.total_cents, v_placed.margin_cents,
                                                                v_placed.zinc_fee_cents, v_placed.card_fee_bps,
                                                                v_placed.card_fee_fixed_cents));
        update concierge.orders
           set final_charge_cents = v_final,
               fee_cents = greatest(0, v_final - v_placed.total_cents)
         where id = p_order_id;
      end if;
      if concierge.setting_int('cost_tracking_enabled') is null then
        raise exception 'settle_order: missing setting cost_tracking_enabled';
      end if;
      if concierge.setting_int('cost_tracking_enabled') = 1 then
        v_excluded := coalesce((select a.costs_excluded from concierge.accounts a where a.user_id = p_user_id), false);
        -- Zinc's fee is our saved setting, not a figure Zinc reported: estimated.
        insert into concierge.cost_events (kind, cents, estimated, excluded, order_id)
        values ('zinc_order_fee', v_placed.zinc_fee_cents, true, v_excluded, p_order_id)
        on conflict (order_id, kind) where kind in ('zinc_order_fee', 'card_fee') do nothing;
        -- The card fee needs the goods total; without it there's nothing to work it out from.
        if v_final is not null then
          insert into concierge.cost_events (kind, cents, estimated, excluded, order_id)
          values ('card_fee', greatest(0, v_final - v_placed.total_cents - v_placed.margin_cents - v_placed.zinc_fee_cents),
                  v_estimated, v_excluded, p_order_id)
          on conflict (order_id, kind) where kind in ('zinc_order_fee', 'card_fee') do nothing;
        end if;
      end if;
    else
      perform concierge.fail_order_row(v_order, coalesce(p_failure_type, 'failed'));
      -- Zinc's own code for why it failed, when it gave one (the app checks its shape).
      if v_price ? 'failure_code' then
        update concierge.orders set failure_code = v_price ->> 'failure_code' where id = p_order_id;
      end if;
    end if;
  end if;
  return concierge.reconcile_round(v_round);
end;
$function$
;

create or replace function concierge.save_ideas(p_run_id uuid, p_ideas jsonb)
  returns integer
  language plpgsql
  security definer
  set search_path = ''
as $function$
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

  if v_run.round_id is null then
    with gone as (
      select x.retailer, x.product_id from concierge.excluded_offers(v_run.person_id, null) x
    )
    delete from concierge.gift_ideas i
     where i.person_id = v_run.person_id and i.user_id = v_run.user_id and i.round_id is null
       and (i.status <> 'proposed'
            -- Only AI ideas are kept: anything else on demand (none today) has no product to match.
            or i.source <> 'generated'
            -- One whose arrive-by has passed in every time zone (UTC's yesterday can still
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
      -- Price, shipping and tax without any fee. The total carries no fee either now, so a
      -- caller that sends no goods sent them as the total.
      coalesce(r.goods_cents, r.est_total_cents)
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
$function$
;

create or replace function concierge.reprice_person_ideas(p_user_id uuid, p_person_id uuid, p_rate_bps integer)
  returns integer
  language plpgsql
  security definer
  set search_path = ''
as $function$
declare
  v_enabled integer := concierge.setting_int('tax_by_address_enabled');
  v_margin integer := concierge.setting_int('fee_part_ai_cents') + concierge.setting_int('fee_part_running_cents');
  v_zinc_fee integer := concierge.setting_int('zinc_fee_cents');
  v_card_bps integer := concierge.setting_int('card_fee_bps');
  v_card_fixed integer := concierge.setting_int('card_fee_fixed_cents');
  v_count integer;
begin
  if v_enabled is null or v_margin is null or v_zinc_fee is null or v_card_bps is null or v_card_fixed is null then
    raise exception 'reprice_person_ideas: missing setting' using errcode = 'P0001';
  end if;
  if v_enabled <> 1 or p_rate_bps is null or p_rate_bps not between 0 and 2000 then
    return 0;
  end if;

  -- New figures come from i (the row as it is once locked), never from s, so a row changed
  -- under the lock is priced from its latest values. The total keeps any fee already in it
  -- (an idea saved before the wallet went has Zinc's old fee in its total). A round idea's
  -- over_budget is re-judged the way the idea run judges it: the buyer's whole card charge
  -- against the round's budget. A Gift ideas idea was judged against the next occasion's
  -- budget, which isn't saved, so it keeps its flag until the next run.
  update concierge.gift_ideas i
     set est_tax_cents = concierge.tax_cents(i.price_cents, p_rate_bps),
         goods_cents = i.price_cents + i.est_shipping_cents + concierge.tax_cents(i.price_cents, p_rate_bps),
         est_total_cents = i.price_cents + i.est_shipping_cents + concierge.tax_cents(i.price_cents, p_rate_bps)
                           + i.est_total_cents - coalesce(i.goods_cents, i.price_cents + i.est_shipping_cents + i.est_tax_cents),
         over_budget = case
           when i.round_id is null then i.over_budget
           else coalesce(
             concierge.card_charge_cents(i.price_cents + i.est_shipping_cents + concierge.tax_cents(i.price_cents, p_rate_bps),
                                         v_margin, v_zinc_fee, v_card_bps, v_card_fixed)
               > s.budget_cents,
             false)
         end
    from (select g.id, r.budget_cents
            from concierge.gift_ideas g
            left join concierge.gift_rounds r on r.id = g.round_id
           where g.user_id = p_user_id
             and g.status = 'proposed'
             and (g.person_id = p_person_id or r.person_id = p_person_id)
             and (g.round_id is null or r.status in ('generating', 'awaiting_approval', 'needs_attention', 'ordered'))) s
   where i.id = s.id
     and i.user_id = p_user_id
     and i.status = 'proposed'
     and i.est_tax_cents is distinct from concierge.tax_cents(i.price_cents, p_rate_bps);

  get diagnostics v_count = row_count;
  return v_count;
end;
$function$
;

create or replace function concierge.cost_per_gift(p_now timestamp with time zone)
  returns jsonb
  language plpgsql
  stable security definer
  set search_path = ''
as $function$
declare
  v_enabled integer := concierge.setting_int('cost_tracking_enabled');
  v_days integer;
  v_fee integer;
  v_since timestamptz;
  v_start timestamptz;
  v_result jsonb;
begin
  if v_enabled is null then
    raise exception 'cost_per_gift: missing setting cost_tracking_enabled';
  end if;
  if v_enabled = 0 then
    return null;
  end if;

  v_days := concierge.setting_int('cost_window_days');
  -- Zinc's fee per order, which card orders pay (zinc_fee_cents).
  v_fee := concierge.setting_int('zinc_fee_cents');
  select (s.value #>> '{}')::timestamptz into v_since from concierge.app_settings s where s.key = 'cost_tracking_since';
  if v_days is null then
    raise exception 'cost_per_gift: missing setting cost_window_days';
  end if;
  if v_since is null then
    raise exception 'cost_per_gift: missing setting cost_tracking_since';
  end if;
  if v_fee is null then
    raise exception 'cost_per_gift: missing setting zinc_fee_cents';
  end if;

  v_start := greatest(p_now - make_interval(days => v_days), v_since);

  with gifts as (
    select o.placed_at
      from concierge.orders o
     where o.status in ('placed', 'shipped', 'delivered')
       and o.placed_at > v_start and o.placed_at <= p_now
       and not coalesce((select a.costs_excluded from concierge.accounts a where a.user_id = o.user_id), false)
  ),
  costs as (
    select c.kind, c.cents, c.estimated, c.excluded
      from concierge.cost_events c
     where c.created_at > v_start and c.created_at <= p_now
       and c.kind in ('ai_ideas', 'ai_capture', 'lookup_ideas', 'lookup_price_check', 'lookup_paste', 'lookup_photo_repair')
  ),
  -- What card orders actually paid Zinc and the card company, per order. Excluded rows
  -- are kept here, for excludedCents.
  card_costs as (
    select c.kind, c.cents, c.excluded
      from concierge.cost_events c
     where c.created_at > v_start and c.created_at <= p_now
       and c.kind in ('zinc_order_fee', 'card_fee')
  ),
  months as (
    select b.month, array_agg(b.vendor order by b.vendor) as vendors, sum(b.cents) as cents
      from concierge.monthly_bills b
     where (b.month::timestamp at time zone 'utc') >= v_start
       and ((b.month + interval '1 month') at time zone 'utc') <= p_now
     group by b.month
  )
  select jsonb_build_object(
    'since', to_char(v_start at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'windowDays', v_days,
    'gifts', (select count(*) from gifts),
    'aiCents', (select coalesce(sum(cents), 0) from costs where not excluded and kind in ('ai_ideas', 'ai_capture')),
    'lookupCents', (select coalesce(sum(cents), 0) from costs where not excluded and kind in ('lookup_ideas', 'lookup_price_check')),
    -- Lookups made for lists, not for a concierge gift.
    'listLookupCents', (select coalesce(sum(cents), 0) from costs where not excluded and kind in ('lookup_paste', 'lookup_photo_repair')),
    'aiRecords', (select count(*) from costs where not excluded and kind in ('ai_ideas', 'ai_capture')),
    'aiEstimated', (select count(*) from costs where not excluded and estimated and kind in ('ai_ideas', 'ai_capture')),
    'bills', coalesce((select jsonb_agg(jsonb_build_object('month', to_char(m.month, 'YYYY-MM-DD'), 'vendors', to_jsonb(m.vendors)) order by m.month)
                         from months m), '[]'::jsonb),
    'billCents', (select coalesce(sum(cents), 0) from months),
    'billGifts', (select count(*) from gifts g
                   where exists (select 1 from months m
                                  where (g.placed_at at time zone 'utc') >= m.month
                                    and (g.placed_at at time zone 'utc') < m.month + interval '1 month')),
    'orderFeeCents', v_fee,
    -- Card orders settled, with their own Zinc and card fees; orderFeeCents is today's Zinc
    -- fee setting. A store-cancelled card order keeps its rows, so this counts settled orders,
    -- not completed gifts.
    'cardGifts', (select count(*) from card_costs where not excluded and kind = 'zinc_order_fee'),
    'zincFeeCents', (select coalesce(sum(cents), 0) from card_costs where not excluded and kind = 'zinc_order_fee'),
    -- An order settled with no total has no card_fee row, so the card fee is averaged over these.
    'cardFeeOrders', (select count(*) from card_costs where not excluded and kind = 'card_fee'),
    'cardFeeCents', (select coalesce(sum(cents), 0) from card_costs where not excluded and kind = 'card_fee'),
    -- An excluded account's card costs are counted here too.
    'excludedCents', (select coalesce(sum(cents), 0) from costs where excluded)
                     + (select coalesce(sum(cents), 0) from card_costs where excluded))
  into v_result;

  return v_result;
end;
$function$
;

create or replace function concierge.approve_round_orders(p_round_id uuid, p_user_id uuid, p_lock timestamp with time zone, p_orders jsonb, p_list_buy boolean)
  returns SETOF concierge.orders
  language plpgsql
  security definer
  set search_path = ''
as $function$
declare
  r concierge.gift_rounds;
  v_el jsonb;
  v_order concierge.orders;
  v_ids uuid[] := '{}';
  v_item uuid;
  a concierge.accounts;
begin
  select * into r from concierge.gift_rounds where id = p_round_id for update;
  if not found or r.user_id is distinct from p_user_id then
    raise exception 'approve_round: round not found' using errcode = 'P0001';
  end if;
  -- The card comes from the account, under its lock (after the round's), never
  -- from the caller. No account row means no card (check_card_order refuses).
  select * into a from concierge.accounts where user_id = p_user_id for update;
  if r.locked_until is distinct from p_lock then
    raise exception 'approve_round: lease not held' using errcode = 'P0001';
  end if;
  if r.closed_at is not null
     or (not p_list_buy and r.status <> 'awaiting_approval')
     or (p_list_buy and r.status in ('delivered', 'complete', 'skipped', 'generating')) then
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
  -- A list purchase is one gift from the list, or a direct buy's gift.
  if p_list_buy
     and (jsonb_array_length(p_orders) <> 1
          or not exists (select 1 from concierge.gift_ideas i
                          where i.id = (p_orders -> 0 ->> 'idea_id')::uuid and i.round_id = p_round_id
                            and i.user_id = p_user_id and i.source in ('list', 'direct'))) then
    raise exception 'approve_round: list_buy takes one list gift' using errcode = 'P0001';
  end if;
  -- The buyer needs card payments on, a saved card and a phone, and the
  -- fees the buyer was shown must still be today's.
  perform concierge.check_card_order(a, p_orders, 'approve_round');
  -- A list purchase sits beside the round's other gifts, with its own cap (T104).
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
  -- A pick's re-priced totals, when sent, come as all three and add up against the idea
  -- as saved: goods = price + shipping + tax, total = goods + the fee already in the idea's
  -- total. A null anywhere (a field sent as null, an idea with no goods_cents) is refused.
  if exists (select 1
               from jsonb_array_elements(p_orders) e
               join concierge.gift_ideas i on i.id = (e ->> 'idea_id')::uuid
              where (e ? 'est_tax_cents' or e ? 'goods_cents' or e ? 'est_total_cents')
                and not coalesce((e ->> 'est_tax_cents')::integer >= 0
                     and (e ->> 'goods_cents')::integer is not distinct from
                         i.price_cents + i.est_shipping_cents + (e ->> 'est_tax_cents')::integer
                     and (e ->> 'est_total_cents')::integer is not distinct from
                         (e ->> 'goods_cents')::integer + (i.est_total_cents - i.goods_cents),
                     false)) then
    raise exception 'approve_round: bad totals' using errcode = 'P0001';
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
     -- Nor a product already bought for this person and still in progress, or given for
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
                                  list_buy)
    values (p_user_id, p_round_id, (v_el ->> 'idea_id')::uuid, 'connect', (v_el ->> 'max_price_cents')::integer,
            concierge.card_charge_cents((v_el ->> 'max_price_cents')::integer, (v_el ->> 'margin_cents')::integer, (v_el ->> 'zinc_fee_cents')::integer,
                                        (v_el ->> 'card_fee_bps')::integer, (v_el ->> 'card_fee_fixed_cents')::integer) - (v_el ->> 'max_price_cents')::integer,
            v_el ->> 'gift_message', 'held', 'retry', v_el ->> 'ship_to',
            v_el -> 'address' ->> 'city', v_el -> 'address' ->> 'state',
            v_el ->> 'address_source',
            case when v_el ->> 'address_source' = 'shared'
                 then coalesce((v_el ->> 'address_owner_id')::uuid,
                               (select l.owner_id from lists.active_link(r.person_id) l)) end,
            -- The order saves the fees it was approved with (the ones the buyer
            -- saw, checked against today's settings above), the most the card can be
            -- charged, and the card itself; it is only ever sent on that card.
            (v_el ->> 'margin_cents')::integer,
            (v_el ->> 'zinc_fee_cents')::integer,
            (v_el ->> 'card_fee_bps')::integer,
            (v_el ->> 'card_fee_fixed_cents')::integer,
            concierge.card_charge_cents((v_el ->> 'max_price_cents')::integer, (v_el ->> 'margin_cents')::integer, (v_el ->> 'zinc_fee_cents')::integer,
                                        (v_el ->> 'card_fee_bps')::integer, (v_el ->> 'card_fee_fixed_cents')::integer),
            a.stripe_payment_method_id,
            p_list_buy)
    returning * into v_order;
    insert into concierge.order_addresses (order_id, user_id, recipient_first_name, recipient_last_name, address_line1,
                                           address_line2, city, state, zip, country, phone)
    values (v_order.id, p_user_id, v_el -> 'address' ->> 'recipient_first_name', v_el -> 'address' ->> 'recipient_last_name',
            v_el -> 'address' ->> 'address_line1', v_el -> 'address' ->> 'address_line2', v_el -> 'address' ->> 'city',
            v_el -> 'address' ->> 'state', v_el -> 'address' ->> 'zip', v_el -> 'address' ->> 'country',
            v_el -> 'address' ->> 'phone');
    update concierge.gift_ideas
       set status = 'selected',
           est_tax_cents = coalesce((v_el ->> 'est_tax_cents')::integer, est_tax_cents),
           goods_cents = coalesce((v_el ->> 'goods_cents')::integer, goods_cents),
           est_total_cents = coalesce((v_el ->> 'est_total_cents')::integer, est_total_cents)
     where id = v_order.idea_id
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
$function$
;

create or replace function concierge.replace_failed_order(p_round_id uuid, p_user_id uuid, p_lock timestamp with time zone, p_failed_order_id uuid, p_order jsonb)
  returns SETOF concierge.orders
  language plpgsql
  security definer
  set search_path = ''
as $function$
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
  v_new_goods integer := (p_order ->> 'new_goods_cents')::integer;
begin
  select * into r from concierge.gift_rounds where id = p_round_id for update;
  if not found or r.user_id is distinct from p_user_id or r.locked_until is distinct from p_lock then
    raise exception 'replace_failed_order: lease not held' using errcode = 'P0001';
  end if;
  -- The card, from the account under its lock, as approve_round.
  select * into a from concierge.accounts where user_id = p_user_id for update;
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
  -- itself was fine: a price rise, an address failure, a card to replace, or a store
  -- that couldn't take it.
  select * into v_idea from concierge.gift_ideas
   where id = (p_order ->> 'idea_id')::uuid and round_id = p_round_id and user_id = p_user_id;
  v_found := found;
  v_same := v_found and v_idea.id = v_old.idea_id;
  if not v_found
     or (v_same and v_old.failure_type not in ('price_up', 'address_withdrawn', 'address_rejected', 'card_needed', 'failed'))
     or (not v_same and v_idea.status <> 'proposed') then
    raise exception 'replace_failed_order: replaced' using errcode = 'P0001';
  end if;
  -- A failed list purchase is fixed only as the same gift, never by a round idea,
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

  -- A card gift the store couldn't take is tried again at most
  -- store_failure_retries_per_gift times. Its failures before this one count,
  -- whatever became of them.
  if v_same and v_old.failure_type = 'failed' then
    if concierge.setting_int('store_failure_retries_per_gift') is null then
      raise exception 'replace_failed_order: missing setting store_failure_retries_per_gift';
    end if;
    if (select count(*) from concierge.orders o
         where o.idea_id = v_idea.id and o.id <> v_old.id
           and o.status = 'failed' and o.failure_type = 'failed')
       >= concierge.setting_int('store_failure_retries_per_gift') then
      raise exception 'replace_failed_order: retried' using errcode = 'P0001';
    end if;
  end if;

  -- An address failure ships to a fixed address with its snapshot saved, never
  -- re-read from the recipient.
  if v_old.failure_type in ('address_withdrawn', 'address_rejected')
     and not coalesce(p_order ->> 'ship_to' in ('buyer', 'other') and p_order ->> 'address_source' = 'own', false) then
    raise exception 'replace_failed_order: fixed address' using errcode = 'P0001';
  end if;

  -- The replacement passes the same card checks as approving.
  perform concierge.check_card_order(a, jsonb_build_array(p_order), 'replace_failed_order');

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

  update concierge.orders set resolved = true where id = v_old.id;
  -- placeRound's cap re-check follows the new price. So does a card gift
  -- bought again at today's price, and the goods move with the total.
  if v_same and (v_old.failure_type = 'price_up' or (v_old.failure_type in ('card_needed', 'failed') and v_new_total > 0)) then
    update concierge.gift_ideas
       set est_total_cents = v_new_total,
           -- The total carries no fee now, so a caller that sends no goods sent them as the total.
           goods_cents = coalesce(v_new_goods, v_new_total),
           -- A round with no budget has nothing to be over.
           over_budget = coalesce(v_new_total > r.budget_cents, false)
     where id = v_idea.id;
  end if;

  insert into concierge.orders (user_id, round_id, idea_id, funding_mode, max_price_cents, fee_cents, gift_message,
                                status, hold_reason, ship_to, ship_city, ship_state, address_source,
                                address_owner_id,
                                margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents,
                                max_charge_cents, payment_method_id,
                                list_buy)
  values (p_user_id, p_round_id, v_idea.id, 'connect', (p_order ->> 'max_price_cents')::integer,
          concierge.card_charge_cents((p_order ->> 'max_price_cents')::integer, (p_order ->> 'margin_cents')::integer, (p_order ->> 'zinc_fee_cents')::integer,
                                      (p_order ->> 'card_fee_bps')::integer, (p_order ->> 'card_fee_fixed_cents')::integer) - (p_order ->> 'max_price_cents')::integer,
          p_order ->> 'gift_message', 'held', 'retry', p_order ->> 'ship_to',
          p_order -> 'address' ->> 'city', p_order -> 'address' ->> 'state', p_order ->> 'address_source',
          case when p_order ->> 'address_source' = 'shared'
               then coalesce((p_order ->> 'address_owner_id')::uuid,
                             (select l.owner_id from lists.active_link(r.person_id) l)) end,
          -- today's fees (as checked) and card, as approve_round.
          (p_order ->> 'margin_cents')::integer,
          (p_order ->> 'zinc_fee_cents')::integer,
          (p_order ->> 'card_fee_bps')::integer,
          (p_order ->> 'card_fee_fixed_cents')::integer,
          concierge.card_charge_cents((p_order ->> 'max_price_cents')::integer, (p_order ->> 'margin_cents')::integer, (p_order ->> 'zinc_fee_cents')::integer,
                                      (p_order ->> 'card_fee_bps')::integer, (p_order ->> 'card_fee_fixed_cents')::integer),
          a.stripe_payment_method_id,
          v_old.list_buy) -- The re-buy keeps the mark.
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
$function$
;

create or replace function concierge.list_buy_round(p_user_id uuid, p_person_id uuid, p_occasion_id uuid, p_round jsonb, p_now timestamp with time zone)
  returns TABLE(round_id uuid, lock timestamp with time zone)
  language plpgsql
  security definer
  set search_path = ''
as $function$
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
  if v_today >= r.ship_by_deadline then
    raise exception 'list_buy_round: past_ship_by' using errcode = 'P0001';
  end if;

  -- The lease, as claim_round_now takes it.
  v_lock := p_now + make_interval(mins => v_lock_minutes);
  update concierge.gift_rounds set locked_until = v_lock, attempts = attempts + 1 where id = r.id;
  return query select r.id, v_lock;
end;
$function$
;
create or replace function concierge.reconcile_round(p_round_id uuid, p_context text DEFAULT NULL::text)
  returns concierge.round_status
  language plpgsql
  security definer
  set search_path = ''
as $function$
declare
  r concierge.gift_rounds;
  v_item uuid;
  v_status concierge.round_status;
  v_reason text;
  v_hold_count integer;
  v_next timestamptz;
  v_placing boolean;
  v_unconfirmed boolean;
  v_failed text;
  v_held text;
  v_placed boolean;
  v_delivered boolean;
  v_ctx text;
begin
  if p_context is not null and p_context not in ('cancel', 'deadline') then
    raise exception 'Unknown reconcile context %', p_context using errcode = '22023';
  end if;

  select * into r from concierge.gift_rounds where id = p_round_id for update;
  if not found then
    return null;
  end if;
  if r.status in ('skipped', 'delivered', 'complete') then
    return r.status;
  end if;

  -- A closed round is always reconciled as closing: a hold that turns up
  -- after the close (it shouldn't) is cancelled, never emailed or placed.
  v_ctx := coalesce(p_context, case when r.closed_at is not null then 'closed' end);

  if v_ctx is not null then
    -- Any close (the deadline, the cancel link, skip_open_rounds) hands the
    -- failures the buyer hasn't heard about to the late email, before they're resolved.
    -- Never a store cancel. The gift was bought and refunded, so "you haven't
    -- been charged" would be untrue; once resolved, the daily news tells it.
    update concierge.orders set failed_after_close = true
     where id in (select x from concierge.untold_failures(p_round_id) x)
       and failure_type is distinct from 'store_cancelled';
    update concierge.orders
       set status = 'cancelled',
           failure_type = case v_ctx when 'deadline' then 'held_expired' when 'cancel' then 'cancelled' else 'round_closed' end
     where round_id = p_round_id and status = 'held';
    update concierge.orders
       set resolved = true
     where round_id = p_round_id and status = 'failed' and not resolved;
    -- List picks of this round with no live order left, here or in another
    -- of the user's rounds that picked the same list gift.
    for v_item in
      select distinct i.list_item_id
        from concierge.gift_ideas i
       where i.round_id = p_round_id
         and i.list_item_id is not null
         and not exists (
           select 1
             from concierge.gift_ideas i2
             join concierge.orders o on o.idea_id = i2.id
            where i2.user_id = r.user_id and i2.list_item_id = i.list_item_id
              and o.status <> 'cancelled' and not (o.status = 'failed' and o.resolved))
    loop
      perform lists.release_for_order(v_item, r.user_id);
    end loop;
  end if;

  select
    coalesce(bool_or(o.status = 'placing'), false),
    coalesce(bool_or(o.status = 'unconfirmed'), false),
    (array_agg(case o.failure_type when 'price_up' then 'price_up' when 'out_of_stock' then 'out_of_stock'
                                   when 'too_late' then 'too_late' else 'failed' end
               order by case o.failure_type when 'price_up' then 1 when 'out_of_stock' then 2 when 'too_late' then 3 else 4 end)
       filter (where o.status = 'failed'))[1],
    (array_agg(o.hold_reason
               order by array_position(array['address', 'setup', 'funds', 'not_allowed', 'paused', 'retry'], o.hold_reason))
       filter (where o.status = 'held'))[1],
    coalesce(bool_or(o.status in ('placed', 'shipped', 'delivered', 'refunded')), false),
    -- At least one gift arrived, and every given order has.
    coalesce(bool_or(o.status = 'delivered'), false)
      and coalesce(bool_and(o.status = 'delivered') filter (where concierge.order_is_given(o.status, o.resolved)), false)
    into v_placing, v_unconfirmed, v_failed, v_held, v_placed, v_delivered
    from concierge.orders o
   where o.round_id = p_round_id
     and o.status <> 'cancelled'
     and not (o.status = 'failed' and o.resolved);

  -- Anything the customer must hear about comes before a gift on its way,
  -- so a hold next to a placing order is emailed at once (owner rule).
  -- Held before failed. Failures are told by their own keys whatever the
  -- reason, so the reason only has to drive the holds (emails and placing).
  if v_unconfirmed then
    v_status := 'needs_attention'; v_reason := 'unconfirmed';
  elsif v_held is not null then
    v_status := 'needs_attention'; v_reason := v_held;
  elsif v_failed is not null then
    v_status := 'needs_attention'; v_reason := v_failed;
  elsif v_delivered then
    v_status := 'delivered';
  elsif v_placing then
    v_status := 'ordered';
  elsif v_placed then
    v_status := 'ordered';
  elsif v_ctx is not null then
    v_status := 'skipped';
  else
    -- Nothing on the money path yet (or any more): leave the round as it is.
    return r.status;
  end if;

  v_hold_count := r.hold_count;
  if v_reason in ('setup', 'address', 'unconfirmed')
     and v_reason is distinct from r.last_emailed_reason
     and not (r.status = 'needs_attention' and r.attention_reason is not distinct from v_reason) then
    v_hold_count := v_hold_count + 1;
  end if;

  if v_status in ('skipped', 'delivered') then
    v_next := null;
  elsif v_status = 'ordered' then
    v_next := r.ship_by_deadline::timestamp at time zone 'utc';
  elsif v_reason in ('setup', 'address', 'unconfirmed')
        and not exists (select 1 from concierge.round_sends s
                         where s.round_id = p_round_id and s.step = 'hold:' || v_hold_count || ':notice') then
    v_next := now();
  -- An untold failure, whatever the round's reason, is told now.
  elsif exists (select 1 from concierge.untold_failures(p_round_id)) then
    v_next := now();
  else
    v_next := ((now() at time zone 'utc')::date + 1)::timestamp at time zone 'utc';
  end if;

  update concierge.gift_rounds
     set status = v_status,
         attention_reason = v_reason,
         hold_count = v_hold_count,
         next_action_at = v_next,
         closed_at = case when p_context is not null then coalesce(closed_at, now()) else closed_at end
   where id = p_round_id;
  return v_status;
end;
$function$
;
