-- The shipped email (T121): when a bought gift is first seen shipped, the buyer is told once,
-- with each package's carrier and tracking link and the expected day. The webhook that moves the
-- order to shipped tells it at once; the daily run tells any still untold. Either claims
-- shipped:<order id> once. The checks widen, one setting is added, and shipped_order reads one
-- order for the webhook; old code ignores all of them.

-- ─── setting (T23, E7) ──────────────────────────────────────────────────────
insert into concierge.app_settings (key, value, description) values
  ('shipped_email_enabled', '1', 'The "your gift shipped" email, one per gift, from the daily run. 0 turns it off; the late, back-on-time and delivered emails go out as before.')
on conflict (key) do nothing;

-- ─── notifications.kind: gift_shipped ───────────────────────────────────────
alter table concierge.notifications drop constraint notifications_kind_check;
alter table concierge.notifications
  add constraint notifications_kind_check check (kind in (
    'test', 'heads_up', 'reminder', 'final_notice', 'needs_attention', 'reaction_prompt',
    'needs_address', 'skipped', 'hold_funds', 'hold_setup', 'hold_address', 'hold_trouble',
    'hold_unconfirmed', 'price_up', 'out_of_stock', 'too_late', 'missed_on_us', 'ordered',
    'failed_late', 'failed_several', 'check_your_address', 'notes_tip', 'who_is_this',
    'notes_not_read', 'notes_cant_cancel', 'no_ideas',
    'tracking_news', 'gift_late', 'gift_on_time', 'store_cancelled_late', 'delivered',
    'gift_shipped'
  ));

-- ─── round_sends.step: shipped:<order id> ───────────────────────────────────
alter table concierge.round_sends drop constraint round_sends_step_check;
alter table concierge.round_sends
  add constraint round_sends_step_check check (
    step ~ '^(heads_up|reminder_[12]|final_notice|skipped|address_request|address_reminder_[12]|address_final_notice|hold_trouble|missed_on_us|held_cancelled|shared_address|no_ideas|no_ideas_again|no_ideas_late|delivered|reaction_prompt)$'
    or step ~ '^(heads_up|reminder_[12]|final_notice|no_ideas|no_ideas_again)@[0-9]+$'
    or step ~ '^hold:[0-9]+:(notice|reminder|final|deadline)$'
    or step ~ '^hold:[0-9]+:short:[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or step ~ '^fail:[0-9]+:notice$'
    or step ~ '^(fail|ordered|late_fail):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or step ~ '^(late|ontime|cancel_late|shipped):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or step ~ '^(late|ontime):([2-9]|[1-9][0-9]+):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  );

-- ─── shipped_order ──────────────────────────────────────────────────────────
-- One order still shipped, in tracking_candidates' shape, whatever its occasion date: the
-- webhook tells a gift that ships after the day too. Nothing for any other status.
create function concierge.shipped_order(p_order_id uuid)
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
   where o.id = p_order_id and o.status = 'shipped';
$$;

revoke all on function concierge.shipped_order(uuid) from public, anon, authenticated;
grant execute on function concierge.shipped_order(uuid) to service_role;
