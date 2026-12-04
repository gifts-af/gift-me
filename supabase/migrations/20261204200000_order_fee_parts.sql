-- A card order keeps the two parts of our margin it was charged with: AI suggestions and hosting
-- (fee_part_ai_cents and fee_part_running_cents at approval). The receipt shows these, never
-- today's settings, so a fee change can't rewrite what a past order says it paid for. Null when
-- the parts aren't known; the receipt then shows the fee as one line.
alter table concierge.orders
  add column fee_part_ai_cents integer check (fee_part_ai_cents >= 0),
  add column fee_part_running_cents integer check (fee_part_running_cents >= 0),
  add constraint orders_fee_parts_make_margin check (
    (fee_part_ai_cents is null and fee_part_running_cents is null)
    or (fee_part_ai_cents is not null and fee_part_running_cents is not null
        and fee_part_ai_cents + fee_part_running_cents = margin_cents));
comment on column concierge.orders.fee_part_ai_cents is
  'Card orders: the AI suggestions part of margin_cents, as charged. Null when not known. Server only.';
comment on column concierge.orders.fee_part_running_cents is
  'Card orders: the hosting part of margin_cents, as charged. Null when not known. Server only.';

-- Written on insert when the caller didn't set them. approve_round_orders (approve and list buy) and
-- replace_failed_order run check_card_order first, which refuses a margin that isn't today's sum, so
-- today's parts are the ones charged. fail_order_row copies an order's own parts (below). When the
-- settings don't add up to the order's margin, the parts aren't known and stay null, never guessed.
create function concierge.set_order_fee_parts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ai integer := concierge.setting_int('fee_part_ai_cents');
  v_running integer := concierge.setting_int('fee_part_running_cents');
begin
  if new.margin_cents is not null and new.fee_part_ai_cents is null and new.fee_part_running_cents is null
     and v_ai + v_running = new.margin_cents then
    new.fee_part_ai_cents := v_ai;
    new.fee_part_running_cents := v_running;
  end if;
  return new;
end;
$$;
revoke all on function concierge.set_order_fee_parts() from public, anon, authenticated;
create trigger set_order_fee_parts before insert on concierge.orders
  for each row execute function concierge.set_order_fee_parts();

-- Earlier card orders: until the owner changed the parts by hand on 2026-12-04 at 11:19 UTC, they
-- had only ever been 65 + 35 cents (20261130120000_card_payments), so an order made before then
-- with a 100-cent margin was charged exactly those. Anything else stays unknown.
update concierge.orders
   set fee_part_ai_cents = 65, fee_part_running_cents = 35
 where funding_mode = 'connect' and margin_cents = 100 and fee_part_ai_cents is null
   and created_at < '2026-12-04 11:19:00+00';

-- An order made again after a rejected address keeps the parts of the order it replaces, not
-- today's. Unchanged from 20261202130000_list_buy apart from the two copied columns.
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
                                  list_buy, fee_part_ai_cents, fee_part_running_cents) -- New: the parts it was charged.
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
$$;
