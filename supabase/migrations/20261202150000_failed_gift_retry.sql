-- Trying a failed card gift again. When the store couldn't take a card order
-- (failure_type 'failed', which is also what an unknown Zinc code becomes), the
-- fix page offers the same gift again through replace_failed_order, at today's
-- price and under today's "Most you'll pay", as it already does for a card that
-- couldn't be charged (card_needed).
--
-- Rules:
--   * Card orders only. Every account pays by card now; a wallet order keeps
--     today's ways out.
--   * At most store_failure_retries_per_gift tries again per gift: once this
--     gift's other plain failures reach it, the replace is refused ('retried')
--     and only another gift or Skip remain. A missing setting refuses too.
--   * The new order is a new row, so it has its own idempotency key and Zinc
--     reference; the failed one is marked resolved; orders_one_live_per_idea
--     and the round lease still keep it to one live order per idea (T26).
--
-- replace_failed_order is copied from its latest definition in
-- 20261202130000_list_buy.sql. Only the lines marked New differ. Same
-- signature, so create or replace keeps its grants. Expand-only (E7): a setting
-- and a function that allows one more case. The off switch is connect_enabled
-- (check_card_order refuses every card order), or the setting at 0.

insert into concierge.app_settings (key, value, description) values
  ('store_failure_retries_per_gift', '1', 'How many times a card gift the store couldn''t take (failure_type failed) may be tried again from its fix page. 0 turns trying again off.');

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
     or (v_same and v_old.failure_type not in ('price_up', 'address_withdrawn', 'address_rejected', 'card_needed')
         and not (v_old.failure_type = 'failed' and v_old.funding_mode = 'connect' and v_mode = 'connect')) -- New: a card order the store couldn't take.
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

  -- New: a card gift the store couldn't take is tried again at most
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
  if v_same and (v_old.failure_type = 'price_up' or (v_old.failure_type in ('card_needed', 'failed') and v_new_total > 0)) then -- New: 'failed'.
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
                                list_buy)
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
$$;
