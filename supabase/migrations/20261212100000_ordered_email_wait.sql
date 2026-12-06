-- One email per round (T122, ALL-219). An "ordered" email waits while another gift of the round
-- is still being placed, so gifts approved together are told together. A delayed queue job sends
-- the confirmed gifts after this wait; the tick is the backstop. Old code ignores it.

-- ─── setting (T23, E7) ──────────────────────────────────────────────────────
insert into concierge.app_settings (key, value, description) values
  ('ordered_email_wait_minutes', '30', 'How long a placed gift''s "ordered" email waits for the round''s other gifts still being placed (placing or unconfirmed), so they go in one email. A delayed job on the round-jobs queue sends the confirmed gifts after this whatever the others are doing; the tick is the backstop. 0 sends at once.')
on conflict (key) do nothing;

-- The shipped email now names every gift of the round shipped together (T122).
update concierge.app_settings
   set description = 'The "your gift shipped" email: from the morning tick, one per round naming every gift shipped and not yet told. 0 turns it off; the late, back-on-time and delivered emails go out as before.'
 where key = 'shipped_email_enabled';

-- ─── The shipped email goes from the morning tick only (owner, 2026-12-05, T121/T122) ─────
-- Every order still shipped whose shipped:<order id> email isn't recorded, whatever its occasion
-- date, so a gift that ships after its day is still told. Only `shipped` (never delivered,
-- placed or failed) and never one already told, so it can't email old orders in bulk. The tick
-- groups them by round. shipped_order served the webhook's send, which is gone.
create function concierge.untold_shipped_orders()
returns table (user_id uuid, round_id uuid, order_id uuid, person_name text, occasion_kind text, occasion_date date,
               title text, status text, est_delivery_date date, placed_at timestamptz, handling_days_max integer,
               delivery_days_max integer, refund_cents integer, failure_type text, resolved boolean, sent_steps text[])
language sql
stable
security definer
set search_path = ''
as $$
  select o.user_id, o.round_id, o.id, p.name, oc.kind, g.occasion_date, i.title, o.status, o.est_delivery_date,
         o.placed_at, i.handling_days_max, i.delivery_days_max, o.refund_cents, o.failure_type, o.resolved,
         coalesce((select array_agg(s.step order by s.step) from concierge.round_sends s
                    where s.round_id = o.round_id and s.step like '%:' || o.id), '{}')
    from concierge.orders o
    join concierge.gift_rounds g on g.id = o.round_id
    join concierge.gift_ideas i on i.id = o.idea_id
    join public.people p on p.id = g.person_id
    join concierge.occasions oc on oc.id = g.occasion_id
   where o.status = 'shipped'
     and not exists (select 1 from concierge.round_sends s where s.round_id = o.round_id and s.step = 'shipped:' || o.id)
   order by o.round_id, o.created_at, o.id;
$$;

revoke all on function concierge.untold_shipped_orders() from public, anon, authenticated;
grant execute on function concierge.untold_shipped_orders() to service_role;

drop function concierge.shipped_order(uuid);
