-- The round approval can save each pick's re-priced totals (tax estimated from where the gift
-- ships). A card buyer's approval will price each pick at the chosen destination and send that
-- pick's est_tax_cents, goods_cents and est_total_cents on its order; approve_round_orders saves
-- them on the idea as it turns selected, in the same transaction as the order, so placing's cap
-- re-check (min of the saved cap and the cap re-worked from the idea's totals) works from the
-- same figures the order was capped on.
--
--   1. The three fields are optional, together. Sent with any one of them, an order is refused
--      'approve_round: bad totals' unless all three are there and they add up: tax 0 or more,
--      goods = the idea's price + shipping + tax, and total = goods + the fee already in the
--      idea's total (est_total_cents - goods_cents, the one fee definition). Every comparison is
--      `is distinct from`, so a null never passes: an idea with no goods_cents saved is refused.
--   2. Sent with none of them, it behaves exactly as before: the idea's totals are left alone.
--      over_budget is never touched here.
--
-- approve_round_orders is copied whole from its latest definition in
-- 20261204190000_direct_buy.sql; only the lines marked New differ. Same signature, so create or
-- replace keeps its grants, and approve_round (the one-line wrapper from
-- 20261202130000_list_buy.sql), buy_list_gift and buy_direct_gift call it unchanged.
-- Expand-only (E7): no table change, and today's code, which sends no totals, runs unchanged
-- against it, before the code that sends them ships and after a rollback of that code.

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
  -- A card buyer needs card payments on, a saved card and a phone, and the
  -- fees the buyer was shown must still be today's.
  if v_mode = 'connect' then
    perform concierge.check_card_order(a, p_orders, 'approve_round');
  end if;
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
  -- New: a pick's re-priced totals, when sent, come as all three and add up against the idea
  -- as saved: goods = price + shipping + tax, total = goods + the fee already in the idea's
  -- total. A null anywhere (a field sent as null, an idea with no goods_cents) is refused.
  if exists (select 1                                                                          -- New.
               from jsonb_array_elements(p_orders) e                                           -- New.
               join concierge.gift_ideas i on i.id = (e ->> 'idea_id')::uuid                  -- New.
              where (e ? 'est_tax_cents' or e ? 'goods_cents' or e ? 'est_total_cents')        -- New.
                and not coalesce((e ->> 'est_tax_cents')::integer >= 0                         -- New.
                     and (e ->> 'goods_cents')::integer is not distinct from                   -- New.
                         i.price_cents + i.est_shipping_cents + (e ->> 'est_tax_cents')::integer -- New.
                     and (e ->> 'est_total_cents')::integer is not distinct from               -- New.
                         (e ->> 'goods_cents')::integer + (i.est_total_cents - i.goods_cents), -- New.
                     false)) then                                                              -- New.
    raise exception 'approve_round: bad totals' using errcode = 'P0001';                       -- New.
  end if;                                                                                      -- New.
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
           est_tax_cents = coalesce((v_el ->> 'est_tax_cents')::integer, est_tax_cents),       -- New.
           goods_cents = coalesce((v_el ->> 'goods_cents')::integer, goods_cents),             -- New.
           est_total_cents = coalesce((v_el ->> 'est_total_cents')::integer, est_total_cents)  -- New.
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
$$;
