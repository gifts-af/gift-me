-- One email a morning (T129). A round step's reminder or plain skip waits on its own round_sends
-- row, and a delayed `morning` job on round-jobs sends one email per buyer. No new table: the
-- round_sends row already carries the step's key, so a rejection's rename (heads_up@1) and a
-- forgotten key act on the held email too, with nothing to keep in step or prune. Only times and
-- a batch id are stored, never names, titles, prices or links (T42): the email is built when it's sent.

-- ─── hold columns ───────────────────────────────────────────────────────────
-- held_at: set while the email waits or is being sent; null once sent, or if it never waited.
-- held_batch: the morning job that claimed it; null while unclaimed. claimed_at: when it was claimed.
alter table concierge.round_sends
  add column held_at timestamptz,
  add column held_batch uuid,
  add column claimed_at timestamptz;

create index round_sends_held_by_user on concierge.round_sends (user_id) where held_at is not null;

-- ─── release_held_send ──────────────────────────────────────────────────────
-- A held email that couldn't be sent: forget its key and make the round due now, in one
-- transaction, so the next tick sends it the usual way. Only the batch that claimed it can; a
-- null batch releases a row no job claimed (the morning.stuck runbook).
create function concierge.release_held_send(p_round_id uuid, p_step text, p_batch uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_gone boolean;
begin
  delete from concierge.round_sends
   where round_id = p_round_id and step = p_step and held_batch is not distinct from p_batch;
  v_gone := found;
  if v_gone then
    update concierge.gift_rounds set next_action_at = now() where id = p_round_id;
  end if;
  return v_gone;
end;
$$;

revoke all on function concierge.release_held_send(uuid, text, uuid) from public, anon, authenticated;
grant execute on function concierge.release_held_send(uuid, text, uuid) to service_role;

-- ─── settings (T23, E7) ─────────────────────────────────────────────────────
insert into concierge.app_settings (key, value, description) values
  ('morning_email_enabled', '1', 'One email a morning (T129): a round job''s reminders (heads-up, reminders, final notice, no ideas) and plain skips wait and go to the buyer as one email. 0 sends each at once, as before; emails already waiting still go.'),
  ('morning_email_wait_minutes', '15', 'How long the first waiting round email of a buyer waits for the others from the same tick before the morning job sends them as one email. 0 sends after the queue''s own delay only.'),
  ('morning_email_stuck_minutes', '60', 'The tick alerts (morning.stuck) when a round email has waited longer than this. 0 turns the alert off.')
on conflict (key) do nothing;
