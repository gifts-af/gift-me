-- The spend guards for an open concierge, where anyone can save a card and a card turns on what
-- costs money:
--
-- 1. On-demand Suggest ideas is capped per account (idea_ondemand_runs_per_day) and for everyone
--    (idea_ondemand_runs_per_day_total) each UTC day, counted in start_idea_run under the account's
--    lock and then the total's, before the run row that lets it spend is written.
-- 2. A visit to Stripe's card page reserves its place (card_session_starts) under the same kind
--    of locks before any Stripe call: card_sessions_per_day and card_sessions_per_day_total.
-- 3. Reading a capture with AI takes a place (capture_reads) the same way: capture_reads_per_day
--    and capture_reads_per_day_total. A refused read leaves the capture unread.
-- 4. begin_placing checks a card order's card before paid features, so a held card gift whose
--    card was removed ends card_needed, not not_allowed.
-- 5. The daily tick prunes the two counting tables (prune_limit_rows).
--
-- Expand-only (E7): the two replaced functions keep their signatures and grants; the rest is new.

-- ─── settings ────────────────────────────────────────────────────────────────
insert into concierge.app_settings (key, value, description) values
  ('idea_ondemand_runs_per_day', '3', 'On-demand Suggest ideas runs one account may start in a UTC day, for any of its people. Each run costs AI and Zinc lookups. A missing value stops the run.'),
  ('idea_ondemand_runs_per_day_total', '50', 'On-demand Suggest ideas runs everyone together may start in a UTC day. A missing value stops the run.'),
  ('capture_reads_per_day', '30', 'Captures one account may have read by AI in a UTC day. Past it the capture is saved unread, for Read them now the next day.'),
  ('capture_reads_per_day_total', '500', 'Captures everyone together may have read by AI in a UTC day.'),
  ('card_sessions_per_day', '5', 'Visits to Stripe''s card page one account may start in a UTC day, reserved before any Stripe call (card testing).'),
  ('card_sessions_per_day_total', '50', 'Visits to Stripe''s card page everyone together may start in a UTC day.')
on conflict (key) do nothing;

-- ─── counting tables ─────────────────────────────────────────────────────────
-- One row per place taken. Only the day's rows count; the tick prunes older ones. Owners may
-- read their own; only the server functions below write.
create table concierge.card_session_starts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
comment on table concierge.card_session_starts is
  'One place taken for a visit to Stripe''s card page, reserved before Stripe is called. Counts the day''s visits; pruned after 2 days.';
create index card_session_starts_user_created on concierge.card_session_starts (user_id, created_at);
create index card_session_starts_created on concierge.card_session_starts (created_at);
alter table concierge.card_session_starts enable row level security;
create policy "Owner can read" on concierge.card_session_starts
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on concierge.card_session_starts from public, anon, authenticated;
grant select on concierge.card_session_starts to authenticated;
grant select, insert, update, delete on concierge.card_session_starts to service_role;

create table concierge.capture_reads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
comment on table concierge.capture_reads is
  'One place taken for reading a capture with AI, before the model is called. Counts the day''s reads; pruned after 2 days.';
create index capture_reads_user_created on concierge.capture_reads (user_id, created_at);
create index capture_reads_created on concierge.capture_reads (created_at);
alter table concierge.capture_reads enable row level security;
create policy "Owner can read" on concierge.capture_reads
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on concierge.capture_reads from public, anon, authenticated;
grant select on concierge.capture_reads to authenticated;
grant select, insert, update, delete on concierge.capture_reads to service_role;

-- ─── reserve_card_session ────────────────────────────────────────────────────
-- 'ok' (a place is reserved), 'user_limit' or 'total_limit'. Called before any Stripe call; the
-- caller's transaction holds the locks until the row is committed, so parallel taps count in turn.
create function concierge.reserve_card_session(p_user_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_per_user integer := concierge.setting_int('card_sessions_per_day');
  v_total integer := concierge.setting_int('card_sessions_per_day_total');
  v_day timestamptz := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
begin
  -- The limits guard against card testing: a missing setting stops the visit, never allows it.
  if v_per_user is null or v_total is null then
    raise exception 'Card session limits are missing';
  end if;
  perform pg_advisory_xact_lock(hashtext('concierge.card_sessions_per_day'), hashtext(p_user_id::text));
  perform pg_advisory_xact_lock(hashtext('concierge.card_sessions_per_day_total'), 0);
  if (select count(*) from concierge.card_session_starts s
       where s.user_id = p_user_id and s.created_at >= v_day) >= v_per_user then
    return 'user_limit';
  end if;
  if (select count(*) from concierge.card_session_starts s where s.created_at >= v_day) >= v_total then
    return 'total_limit';
  end if;
  insert into concierge.card_session_starts (user_id) values (p_user_id);
  return 'ok';
end;
$$;

-- ─── take_capture_read ───────────────────────────────────────────────────────
-- The same for reading a capture. The capture store runs as the signed-in buyer, so a buyer may
-- take their own reads, never another's. 'not_paid' takes nothing: an account that can't read
-- can't use up places from the browser, its own or everyone's.
create function concierge.take_capture_read(p_user_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_per_user integer := concierge.setting_int('capture_reads_per_day');
  v_total integer := concierge.setting_int('capture_reads_per_day_total');
  v_day timestamptz := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
begin
  if (select auth.role()) = 'authenticated' and (select auth.uid()) is distinct from p_user_id then
    raise exception 'take_capture_read: not your account' using errcode = '42501';
  end if;
  if v_per_user is null or v_total is null then
    raise exception 'Capture read limits are missing';
  end if;
  if not concierge.has_paid_features(p_user_id) then
    return 'not_paid';
  end if;
  perform pg_advisory_xact_lock(hashtext('concierge.capture_reads_per_day'), hashtext(p_user_id::text));
  perform pg_advisory_xact_lock(hashtext('concierge.capture_reads_per_day_total'), 0);
  if (select count(*) from concierge.capture_reads c
       where c.user_id = p_user_id and c.created_at >= v_day) >= v_per_user then
    return 'user_limit';
  end if;
  if (select count(*) from concierge.capture_reads c where c.created_at >= v_day) >= v_total then
    return 'total_limit';
  end if;
  insert into concierge.capture_reads (user_id) values (p_user_id);
  return 'ok';
end;
$$;

-- ─── prune_limit_rows ────────────────────────────────────────────────────────
-- The daily tick's housekeeping. The counts read only today (UTC); two days keeps yesterday
-- for a look back. Returns how many rows went, for the tick's log line.
create function concierge.prune_limit_rows()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_visits integer;
  v_reads integer;
begin
  delete from concierge.card_session_starts where created_at < now() - interval '2 days';
  get diagnostics v_visits = row_count;
  delete from concierge.capture_reads where created_at < now() - interval '2 days';
  get diagnostics v_reads = row_count;
  return v_visits + v_reads;
end;
$$;

revoke all on function concierge.reserve_card_session(uuid) from public, anon, authenticated;
revoke all on function concierge.take_capture_read(uuid) from public, anon, authenticated;
revoke all on function concierge.prune_limit_rows() from public, anon, authenticated;
grant execute on function concierge.reserve_card_session(uuid) to service_role;
grant execute on function concierge.take_capture_read(uuid) to authenticated, service_role;
grant execute on function concierge.prune_limit_rows() to service_role;

-- ─── start_idea_run ──────────────────────────────────────────────────────────
-- From 20261127120000_moved_dates.sql; only the lines marked New change.
create or replace function concierge.start_idea_run(p_user_id uuid, p_person_id uuid, p_round_id uuid, p_now timestamptz)
returns table (run_id uuid, refusal text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_lease_ms integer := concierge.setting_int('idea_run_lease_ms');
  v_runs_max integer := concierge.setting_int('idea_round_runs_max');
  v_per_day integer;
  v_day timestamptz;
  v_ended boolean;
  v_od_user integer; -- New.
  v_od_total integer; -- New.
begin
  -- The limits guard AI spend: a missing setting stops the run, never allows it.
  if v_lease_ms is null or v_runs_max is null then
    raise exception 'Idea run settings are missing';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_person_id::text));

  perform 1 from public.people p
   where p.id = p_person_id and p.user_id = p_user_id and p.deleted_at is null;
  if not found then
    return query select null::uuid, 'not_found'::text;
    return;
  end if;
  if p_round_id is not null then
    -- New: locked, so a date change waits for the run or is seen by it, and a round that ended
    -- buys nothing.
    select r.closed_at is not null or r.status = 'skipped' into v_ended
      from concierge.gift_rounds r
     where r.id = p_round_id and r.user_id = p_user_id and r.person_id = p_person_id
       for update;
    if not found then
      return query select null::uuid, 'not_found'::text;
      return;
    end if;
    if v_ended then
      return query select null::uuid, 'closed'::text;
      return;
    end if;
  end if;

  if not concierge.has_paid_features(p_user_id) then
    return query select null::uuid, 'not_paid'::text;
    return;
  end if;

  -- A round whose ideas were all rejected runs again.
  if p_round_id is not null
     and exists (select 1 from concierge.gift_ideas i where i.round_id = p_round_id and i.status <> 'rejected') then
    return query select null::uuid, 'done'::text;
    return;
  end if;

  if exists (
    select 1 from concierge.idea_runs u
     where u.person_id = p_person_id and u.finished_at is null
       and u.started_at > p_now - make_interval(secs => v_lease_ms / 1000.0)
  ) then
    return query select null::uuid, 'busy'::text;
    return;
  end if;

  if p_round_id is not null
     and not (select s.runs_left from concierge.round_idea_state(p_round_id) s) then
    return query select null::uuid, 'limit'::text;
    return;
  end if;

  if p_round_id is not null then
    v_per_day := concierge.setting_int('idea_round_runs_per_day');
    if v_per_day is null then
      raise exception 'Idea run settings are missing';
    end if;
    perform pg_advisory_xact_lock(hashtext('concierge.idea_round_runs_per_day'), 0);
    v_day := date_trunc('day', p_now at time zone 'UTC') at time zone 'UTC';
    if (select count(*) from concierge.idea_runs u
         where u.round_id is not null
           and u.started_at >= v_day and u.started_at < v_day + interval '1 day') >= v_per_day then
      return query select null::uuid, 'daily_limit'::text;
      return;
    end if;
  end if;

  -- New: an on-demand run (no round) is capped per account and for everyone, each UTC day. The
  -- account's lock comes first, then the total's, so two people's tabs on one account count in
  -- turn. Both come after the person's lock, and nothing takes them in the other order. A run
  -- that ended no_credit (our AI credit ran out before any paid reply) spent nothing and isn't
  -- counted. 'ondemand_limit' is the account's cap, 'ondemand_total_limit' everyone's.
  if p_round_id is null then
    v_od_user := concierge.setting_int('idea_ondemand_runs_per_day');
    v_od_total := concierge.setting_int('idea_ondemand_runs_per_day_total');
    if v_od_user is null or v_od_total is null then
      raise exception 'Idea run settings are missing';
    end if;
    perform pg_advisory_xact_lock(hashtext('concierge.idea_ondemand_runs_per_day'), hashtext(p_user_id::text));
    perform pg_advisory_xact_lock(hashtext('concierge.idea_ondemand_runs_per_day_total'), 0);
    v_day := date_trunc('day', p_now at time zone 'UTC') at time zone 'UTC';
    if (select count(*) from concierge.idea_runs u
         where u.round_id is null and u.user_id = p_user_id and u.outcome is distinct from 'no_credit'
           and u.started_at >= v_day and u.started_at < v_day + interval '1 day') >= v_od_user then
      return query select null::uuid, 'ondemand_limit'::text;
      return;
    end if;
    if (select count(*) from concierge.idea_runs u
         where u.round_id is null and u.outcome is distinct from 'no_credit'
           and u.started_at >= v_day and u.started_at < v_day + interval '1 day') >= v_od_total then
      return query select null::uuid, 'ondemand_total_limit'::text;
      return;
    end if;
  end if;

  insert into concierge.idea_runs (user_id, person_id, round_id, started_at)
  values (p_user_id, p_person_id, p_round_id, p_now)
  returning id into v_id;
  return query select v_id, null::text;
end;
$$;

-- ─── begin_placing ───────────────────────────────────────────────────────────
-- From 20261130120000_card_payments.sql; only the card check moves ahead of paid features.
create or replace function concierge.begin_placing(p_round_id uuid, p_lock timestamptz, p_today date, p_orders jsonb)
returns setof concierge.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  r concierge.gift_rounds;
  a concierge.accounts;
  v_gate text;
  v_el jsonb;
  v_owner uuid;
  v_mode text; -- New.
begin
  select * into r from concierge.gift_rounds where id = p_round_id for update;
  if not found then
    return;
  end if;
  select * into a from concierge.accounts where user_id = r.user_id for update;

  if r.locked_until is distinct from p_lock
     or r.status <> 'needs_attention'
     or r.attention_reason is null
     or r.attention_reason not in ('funds', 'setup', 'address', 'paused', 'not_allowed', 'retry')
     or not exists (select 1 from concierge.orders where round_id = p_round_id and status = 'held')
     or exists (select 1 from public.people where id = r.person_id and deleted_at is not null)
     or not exists (select 1 from concierge.occasions where id = r.occasion_id and enabled and deleted_at is null)
     or not (p_today < r.ship_by_deadline)
     or r.closed_at is not null then
    return;
  end if;

  -- The caller must name exactly the held orders, each with a cap, and every
  -- one must end up with an address snapshot.
  if jsonb_typeof(p_orders) <> 'array'
     or (select count(distinct e ->> 'id') from jsonb_array_elements(p_orders) e) <> jsonb_array_length(p_orders)
     or exists (select 1 from jsonb_array_elements(p_orders) e
                 where (e ->> 'max_price_cents') is null
                    or not exists (select 1 from concierge.orders o
                                    where o.id = (e ->> 'id')::uuid and o.round_id = p_round_id and o.status = 'held'))
     or exists (select 1 from concierge.orders o
                 where o.round_id = p_round_id and o.status = 'held'
                   and not exists (select 1 from jsonb_array_elements(p_orders) e where (e ->> 'id')::uuid = o.id))
     or exists (select 1 from jsonb_array_elements(p_orders) e
                 where jsonb_typeof(e -> 'address') is distinct from 'object'
                   and not exists (select 1 from concierge.order_addresses x where x.order_id = (e ->> 'id')::uuid)) then
    return;
  end if;

  -- A shared order ships only to the owner it was approved for, while the
  -- person still links to them (T88). Checked under the round lock, before any
  -- write, so a relink after the app's own check can't slip through; the app then
  -- ends the order as address_withdrawn. A null (missing or deleted) owner never
  -- matches. Older callers send no owner: a stored shared order is checked
  -- against the one it stored.
  v_owner := (select l.owner_id from lists.active_link(r.person_id) l);
  if exists (select 1
               from jsonb_array_elements(p_orders) e
               join concierge.orders o on o.id = (e ->> 'id')::uuid
              where (o.address_source = 'shared'
                     and (o.address_owner_id is null
                          or o.address_owner_id is distinct from v_owner
                          or (jsonb_typeof(e -> 'address') = 'object'
                              and ((e ->> 'address_source') is distinct from 'shared'
                                   or (e ? 'address_owner_id'
                                       and (e ->> 'address_owner_id') is distinct from o.address_owner_id::text)))))
                 -- Any other order may turn out to ship to a shared address read
                 -- fresh, from the owner the person links to now. Older callers
                 -- send no owner key; they get the current link's owner below, so
                 -- rolling the app back still places these. That leaves a relink
                 -- between their read and this call unseen, but only while the
                 -- older code runs: newer callers always send the key.
                 or (o.address_source is distinct from 'shared'
                     and jsonb_typeof(e -> 'address') = 'object'
                     and e ->> 'address_source' = 'shared'
                     and (v_owner is null
                          or (e ? 'address_owner_id'
                              and ((e ->> 'address_owner_id') is null
                                   or (e ->> 'address_owner_id') is distinct from v_owner::text))))) then
    return;
  end if;

  -- New: the held orders say who pays.
  v_mode := (select min(o.funding_mode) from concierge.orders o where o.round_id = p_round_id and o.status = 'held');

  -- Gates, in order: the kill switch, a card order's card, paid features, then setup.
  if coalesce(concierge.setting_int('zinc_ordering_enabled'), 0) <> 1 then
    v_gate := 'paused';
  -- New: a round never mixes the two (an account with held wallet orders is never
  -- switched), so a mix is a bug: fail loudly, but only while ordering is on.
  elsif (select count(distinct o.funding_mode) from concierge.orders o
          where o.round_id = p_round_id and o.status = 'held') <> 1 then
    raise exception 'begin_placing: mixed funding modes' using errcode = 'P0001';
  -- New: card payments have their own switch.
  elsif v_mode = 'connect' and coalesce(concierge.setting_int('connect_enabled'), 0) <> 1 then
    v_gate := 'paused';
  -- New: a card order's card, before paid features. Removing the card also ends paid
  -- features, so checked the other way round the gift would sit held as not_allowed.
  elsif v_mode = 'connect'
        and exists (select 1 from concierge.orders o
                     where o.round_id = p_round_id and o.status = 'held'
                       and o.payment_method_id is distinct from a.stripe_payment_method_id) then
    v_gate := 'card_needed';
  elsif not concierge.has_paid_features(r.user_id) then
    v_gate := 'not_allowed';
  elsif v_mode = 'connect' and (a.user_id is null or a.buyer_phone is null) then -- New.
    v_gate := 'setup';
  elsif v_mode = 'zinc_wallet'
        and (a.user_id is null or a.zinc_connected_at is null or a.zinc_api_key_secret_id is null or a.buyer_phone is null) then
    v_gate := 'setup';
  end if;
  if v_gate = 'paused' and v_mode = 'connect' then
    -- New: a paused card order reads paused whatever it waited on (gate_held_orders).
    update concierge.orders set hold_reason = 'paused' where round_id = p_round_id and status = 'held';
    perform concierge.reconcile_round(p_round_id);
    return;
  end if;
  -- A card order is only sent on the card it was approved with. One whose card was
  -- removed, declined or replaced ends as card_needed, and the buyer taps Buy again;
  -- the rest of the round places on a later try.
  if v_gate = 'card_needed' then
    perform concierge.fail_order_row(o, 'card_needed')
       from concierge.orders o
      where o.round_id = p_round_id and o.status = 'held'
        and o.payment_method_id is distinct from a.stripe_payment_method_id;
    perform concierge.reconcile_round(p_round_id);
    return;
  end if;
  if v_gate is not null then
    -- Only a reason the gate outranks is replaced: an address or funds hold
    -- keeps telling the buyer what to fix (reconcile's hold order).
    update concierge.orders
       set hold_reason = v_gate
     where round_id = p_round_id and status = 'held'
       and array_position(array['address', 'setup', 'funds', 'not_allowed', 'paused', 'retry'], hold_reason)
         > array_position(array['address', 'setup', 'funds', 'not_allowed', 'paused', 'retry'], v_gate);
    perform concierge.reconcile_round(p_round_id);
    return;
  end if;


  for v_el in select * from jsonb_array_elements(p_orders) loop
    if jsonb_typeof(v_el -> 'address') = 'object' then
      insert into concierge.order_addresses (order_id, user_id, recipient_first_name, recipient_last_name, address_line1,
                                             address_line2, city, state, zip, country, phone)
      values ((v_el ->> 'id')::uuid, r.user_id, v_el -> 'address' ->> 'recipient_first_name',
              v_el -> 'address' ->> 'recipient_last_name', v_el -> 'address' ->> 'address_line1',
              v_el -> 'address' ->> 'address_line2', v_el -> 'address' ->> 'city', v_el -> 'address' ->> 'state',
              v_el -> 'address' ->> 'zip', v_el -> 'address' ->> 'country', v_el -> 'address' ->> 'phone')
      on conflict (order_id) do update
        set recipient_first_name = excluded.recipient_first_name, recipient_last_name = excluded.recipient_last_name,
            address_line1 = excluded.address_line1, address_line2 = excluded.address_line2, city = excluded.city,
            state = excluded.state, zip = excluded.zip, country = excluded.country, phone = excluded.phone;
      -- What it's about to ship to, in the same write as the address. New: a
      -- stored shared order keeps its source and owner; any other records the
      -- owner of a shared address read fresh (checked above), or the current
      -- link's when an older caller sends none.
      update concierge.orders
         set ship_city = v_el -> 'address' ->> 'city', ship_state = v_el -> 'address' ->> 'state',
             address_source = case when address_source = 'shared' then address_source
                                   else coalesce(v_el ->> 'address_source', address_source) end,
             address_owner_id = case when address_source = 'shared' then address_owner_id
                                     when v_el ->> 'address_source' = 'shared'
                                       then coalesce((v_el ->> 'address_owner_id')::uuid, v_owner) end
       where id = (v_el ->> 'id')::uuid;
    end if;
    update concierge.orders
       set max_price_cents = least(max_price_cents, (v_el ->> 'max_price_cents')::integer),
           status = 'placing',
           hold_reason = null
     where id = (v_el ->> 'id')::uuid and round_id = p_round_id and status = 'held';
    -- New: a lower cap lowers a card order's maximum charge and fee with it, from its saved fees.
    update concierge.orders
       set max_charge_cents = concierge.card_charge_cents(max_price_cents, margin_cents, zinc_fee_cents,
                                                          card_fee_bps, card_fee_fixed_cents),
           fee_cents = concierge.card_charge_cents(max_price_cents, margin_cents, zinc_fee_cents,
                                                   card_fee_bps, card_fee_fixed_cents) - max_price_cents
     where id = (v_el ->> 'id')::uuid and round_id = p_round_id and status = 'placing' and funding_mode = 'connect';
  end loop;

  perform concierge.reconcile_round(p_round_id);
  return query
    select * from concierge.orders
     where id in (select (e ->> 'id')::uuid from jsonb_array_elements(p_orders) e) and status = 'placing';
end;
$$;
