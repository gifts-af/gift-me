-- A cancel before the store bought the gift is a plain failure.
--
-- Zinc sends order.cancelled for an order that was never placed (still placing or
-- unconfirmed), for example when the order is cancelled in Zinc while it's being placed.
-- store_cancel_order used to settle such an order placed first and then fail it as
-- store_cancelled, so the buyer was told "cancelled and refunded", the gift couldn't be
-- tried again, and placed_at said it was bought. Nothing was bought or charged.
--
-- Now a never-placed order fails as failure_type 'failed' with failure_code
-- 'zinc_cancelled' (fail_order_row, as settle_order fails one), placed_at and refund_cents
-- stay null, and the round reconciles. The app tells it through the ordinary failure path
-- and the fix page offers "Try this gift again". A placed or shipped order keeps the
-- store-cancel path, unchanged.
--
-- The function returns one more column, was_placed, so the app knows which path ran.
-- A new return shape can't be made with create or replace, so it's dropped and made
-- again, with its grants. An app from before this migration reads round_status and
-- applied only, so it still works (E7). Rolling back: a migration restoring the body from
-- 20261124110000_order_tracking.sql.

drop function concierge.store_cancel_order(uuid, uuid, date, integer);

-- ─── store_cancel_order ─────────────────────────────────────────────────────
-- Zinc's order.cancelled. A placing or unconfirmed order was never bought: it's a
-- plain failure the buyer can try again or replace. A placed or shipped order was
-- cancelled by the store after placing, and Zinc refunded it; anything else
-- changes nothing.
-- A store cancel before the ship-by date on an open round is an ordinary failure
-- the buyer can replace. On or after it, or on a closed round, nothing can be bought
-- in time: it's resolved at once and told by the daily news, not as "we couldn't buy
-- it" (failed_after_close stays false), and the round is skipped only if no given
-- order is left.
-- p_refund_cents is Zinc's refund_amount from the event, kept for the emails;
-- null (or anything below 0) when Zinc didn't say. Never kept for a never-placed order.
-- Returns the round's status, whether the cancel applied, and whether the order had
-- been placed (a store cancel) or not (a plain failure); (null, false, false) when the
-- order isn't this user's.
create function concierge.store_cancel_order(p_user_id uuid, p_order_id uuid, p_today date, p_refund_cents integer)
returns table (round_status concierge.round_status, applied boolean, was_placed boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  r concierge.gift_rounds;
  v_round_id uuid;
  v_order concierge.orders;
begin
  select o.round_id into v_round_id from concierge.orders o where o.id = p_order_id and o.user_id = p_user_id;
  if v_round_id is null then
    return query select null::concierge.round_status, false, false;
    return;
  end if;
  select * into r from concierge.gift_rounds where id = v_round_id for update;
  select * into v_order from concierge.orders where id = p_order_id for update;

  -- New: never bought, so a plain failure, as settle_order fails one.
  if v_order.status in ('placing', 'unconfirmed') then
    perform concierge.fail_order_row(v_order, 'failed');
    update concierge.orders set failure_code = 'zinc_cancelled' where id = p_order_id;
    return query select concierge.reconcile_round(v_round_id), true, false;
    return;
  end if;
  if v_order.status not in ('placed', 'shipped') then
    return query select r.status, false, false;
    return;
  end if;

  perform concierge.fail_order_row(v_order, 'store_cancelled');
  update concierge.orders set refund_cents = case when p_refund_cents >= 0 then p_refund_cents end
   where id = p_order_id;

  if p_today >= r.ship_by_deadline or r.closed_at is not null then
    update concierge.orders set resolved = true, failed_after_close = false where id = p_order_id;
    if not exists (select 1 from concierge.orders o
                    where o.round_id = v_round_id and concierge.order_is_given(o.status, o.resolved)) then
      return query select concierge.reconcile_round(v_round_id, 'deadline'), true, true;
      return;
    end if;
  end if;
  return query select concierge.reconcile_round(v_round_id), true, true;
end;
$$;

revoke all on function concierge.store_cancel_order(uuid, uuid, date, integer) from public, anon, authenticated;
grant execute on function concierge.store_cancel_order(uuid, uuid, date, integer) to service_role;
