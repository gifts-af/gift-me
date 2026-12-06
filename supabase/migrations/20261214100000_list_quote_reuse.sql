-- An idea run reuses a list gift's recent Zinc quote instead of paying to look it up again (T123).
--
-- Each idea run priced up to idea_list_lookups_max of the person's list gifts on Zinc, every run,
-- at 1 cent a call, so a round's run and a few Suggest ideas taps re-priced the same gifts within
-- minutes. A list gift's quote (offer, price, delivery days, photo; or "no offer", "unsupported",
-- "the store is orderable") is now kept for list_quote_reuse_hours and reused by any run.
--
-- What this adds:
--   * concierge.list_quotes, one row per product (route) quoted: product data only, under a
--     SHA-256 key of the route, with no user, person, link or list price in it. Only the
--     server (service role) reads or writes it.
--   * the list_quote_reuse_hours setting; 0 turns reuse off (the off switch, E7).
--   * prune_limit_rows, the daily tick's housekeeping, also deletes quotes past the window.
--
-- Buying never reads this table: the price check before a purchase stays a live lookup.
-- Expand only (E7): prune_limit_rows keeps its signature, so create or replace keeps its grants.

insert into concierge.app_settings (key, value, description) values
  ('list_quote_reuse_hours', '24', 'Hours an idea run reuses a list gift''s Zinc quote (price, delivery, photo) instead of paying for a new lookup. Buying always checks the price live. 0 turns reuse off.')
on conflict (key) do nothing;

create table concierge.list_quotes (
  key text primary key check (key ~ '^[0-9a-f]{64}$'),
  quote jsonb not null,
  fetched_at timestamptz not null default now()
);
comment on table concierge.list_quotes is
  'A list gift''s recent Zinc quote, reused by idea runs for list_quote_reuse_hours (T123). Product data only, keyed by a hash of the product''s route; pruned daily.';
create index list_quotes_fetched_at on concierge.list_quotes (fetched_at);
alter table concierge.list_quotes enable row level security;
revoke all on concierge.list_quotes from public, anon, authenticated;
grant select, insert, update, delete on concierge.list_quotes to service_role;

-- ─── prune_limit_rows ────────────────────────────────────────────────────────
-- From 20261202110000_open_concierge_guards.sql; only the lines marked New differ. Quotes past
-- the window are never read again. A missing or negative setting means reuse is off, so every
-- quote goes.
create or replace function concierge.prune_limit_rows()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_visits integer;
  v_reads integer;
  v_hours integer := greatest(coalesce(concierge.setting_int('list_quote_reuse_hours'), 0), 0); -- New.
  v_quotes integer; -- New.
begin
  delete from concierge.card_session_starts where created_at < now() - interval '2 days';
  get diagnostics v_visits = row_count;
  delete from concierge.capture_reads where created_at < now() - interval '2 days';
  get diagnostics v_reads = row_count;
  delete from concierge.list_quotes where fetched_at < now() - make_interval(hours => v_hours); -- New.
  get diagnostics v_quotes = row_count; -- New.
  return v_visits + v_reads + v_quotes; -- New: + v_quotes.
end;
$$;
