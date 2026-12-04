-- The Gift ideas screen checks back for a run going on in the background this often (T23).
-- Data only, expand-only (E7): ships before the code that reads it.
insert into concierge.app_settings (key, value, description) values
  ('idea_run_poll_ms', '5000', 'While an on-demand idea run goes on in the background, how often the Gift ideas screen checks whether it has ended, in milliseconds.')
on conflict (key) do nothing;
