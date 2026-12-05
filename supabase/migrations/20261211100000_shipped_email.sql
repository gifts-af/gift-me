-- The shipped email (T121): when a bought gift is first seen shipped, the buyer is told once,
-- with the carrier, tracking link and expected day. Told from the daily run like the late and
-- back-on-time news, and claimed once per order as shipped:<order id>. Only the checks widen and
-- one setting is added; old code ignores the new key and kind.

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
