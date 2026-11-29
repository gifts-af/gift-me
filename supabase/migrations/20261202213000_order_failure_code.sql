-- Zinc's failure code on a failed order. Expand-only (E7): a nullable column, its grant, and
-- settle_order saving it.
--
-- When Zinc fails an order it says why in its order JSON: job_result.error_details.code, else
-- job_result.error_type (e.g. retailer_unavailable). The app webhook and the sweep read it, check
-- it's a plain lowercase code (never the message text, E6), and pass it to settle_order in p_price
-- as failure_code. The round page and fix page show a line of their own for a code they know.
-- An app rolled back to before this migration sends no failure_code, so nothing is saved: safe.

alter table concierge.orders add column failure_code text
  constraint orders_failure_code_shape check (failure_code ~ '^[a-z][a-z0-9_]{0,63}$');
comment on column concierge.orders.failure_code is
  'Zinc''s code for why the order failed (job_result.error_details.code, else error_type). A code only, never Zinc''s message. Null when Zinc gave none.';
grant select (failure_code) on concierge.orders to authenticated;

-- ─── settle_order: saves the failure code ───────────────────────────────────
create or replace function concierge.settle_order(p_user_id uuid, p_order_id uuid, p_status text, p_failure_type text, p_price jsonb)
returns concierge.round_status
language plpgsql
security definer
set search_path = ''
as $$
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
      -- A card order records what the card was charged, and the fee is that
      -- minus the goods. Without Zinc's figure, it's worked out from the saved
      -- fees. With no goods total at all, the fee stays at the approved cap.
      -- Zinc's fee and the card fee are each counted once per order (the unique index),
      -- whichever of the webhook and the sweep settles it first; nothing while cost
      -- tracking is off. Above the approved maximum, the app alerts (it reads both).
      if v_placed.funding_mode = 'connect' then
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
      end if;
    else
      perform concierge.fail_order_row(v_order, coalesce(p_failure_type, 'failed'));
      -- New: Zinc's own code for why it failed, when it gave one (the app checks its shape).
      if v_price ? 'failure_code' then
        update concierge.orders set failure_code = v_price ->> 'failure_code' where id = p_order_id;
      end if;
    end if;
  end if;
  return concierge.reconcile_round(v_round);
end;
$$;
