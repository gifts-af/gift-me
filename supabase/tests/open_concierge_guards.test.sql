-- The spend guards for an open concierge: on-demand idea runs capped per account and in all,
-- card-page visits and capture reads reserved under a lock before anything is spent, card
-- orders checked for their card before paid features, and who can see or call any of it.
begin;
\ir _helpers.psql
select plan(56);

-- The figures below were written for fee parts of 65 + 35 cents (margin_cents 100); pinned so
-- a later change to the settings doesn't move them.
update concierge.app_settings set value = '65' where key = 'fee_part_ai_cents';
update concierge.app_settings set value = '35' where key = 'fee_part_running_cents';

update concierge.app_settings set value = '1' where key in ('zinc_ordering_enabled', 'connect_enabled');

-- A far-off day of its own, so no other run shares the day's counts.
\set day '''3999-06-16T12:00:00Z'''

create function tests.og_person(p_user uuid)
returns uuid language sql as $$
  insert into public.people (user_id, name, relationship) values (p_user, 'P', 'friend') returning id;
$$;

-- Starts an on-demand run (no round) and returns its refusal, or 'ok'.
create function tests.og_suggest(p_user uuid, p_person uuid, p_now timestamptz)
returns text language plpgsql as $$
declare v_id uuid; v_refusal text;
begin
  select run_id, refusal into v_id, v_refusal from concierge.start_idea_run(p_user, p_person, null, p_now);
  -- Finished at once, so the next start for the same person isn't refused as busy.
  update concierge.idea_runs set finished_at = p_now where id = v_id;
  return coalesce(v_refusal, 'ok');
end $$;

-- A card buyer's round waiting on approval, one idea.
create function tests.og_round(p_user uuid)
returns uuid language plpgsql as $$
declare v_person uuid; v_occasion uuid; v_round uuid;
begin
  insert into public.people (user_id, name, relationship) values (p_user, 'P', 'friend') returning id into v_person;
  insert into concierge.occasions (user_id, person_id, kind) values (p_user, v_person, 'christmas') returning id into v_occasion;
  insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline,
                                     budget_cents, status, next_action_at, locked_until)
  values (p_user, v_person, v_occasion, 2030, current_date + 37, current_date + 30, 5000, 'awaiting_approval', now(),
          now() + interval '10 minutes')
  returning id into v_round;
  insert into concierge.gift_ideas (user_id, round_id, title, price_cents, est_total_cents, goods_cents, rank, source, status)
  values (p_user, v_round, 'Mouse pad', 2000, 2359, 2259, 1, 'generated', 'proposed');
  return v_round;
end $$;

create function tests.og_lock(p_round uuid)
returns timestamptz language sql as $$ select locked_until from concierge.gift_rounds where id = p_round; $$;

create function tests.og_approve(p_round uuid)
returns integer language sql as $$
  select count(*)::integer from concierge.approve_round(p_round, (select user_id from concierge.gift_rounds where id = p_round),
    tests.og_lock(p_round),
    (select jsonb_agg(jsonb_build_object('idea_id', i.id, 'max_price_cents', 2485, 'fee_cents', 100, 'ship_to', 'recipient',
                            'address_source', 'own',
                            'address', jsonb_build_object('recipient_first_name', 'Mary', 'recipient_last_name', 'Allen',
                                                          'address_line1', '12 Oak St', 'city', 'Dayton', 'state', 'OH',
                                                          'zip', '45402', 'country', 'US'),
                            'margin_cents', 100, 'zinc_fee_cents', 100, 'card_fee_bps', 290, 'card_fee_fixed_cents', 30))
       from concierge.gift_ideas i where i.round_id = p_round));
$$;

create function tests.og_place(p_round uuid)
returns integer language sql as $$
  select count(*)::integer from concierge.begin_placing(p_round, tests.og_lock(p_round), current_date,
    coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'max_price_cents', o.max_price_cents))
                from concierge.orders o where o.round_id = p_round and o.status = 'held'), '[]'::jsonb));
$$;

create function tests.og_state(p_round uuid)
returns text language sql as $$
  select o.status || '/' || coalesce(o.failure_type, o.hold_reason, '-')
    from concierge.orders o where o.round_id = p_round order by o.created_at desc limit 1;
$$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

-- Paid by the admin flag here (incidental): the caps are the same for every paid account.
select tests.create_user('og-a@example.com') as a \gset
select tests.create_user('og-b@example.com') as b \gset
select tests.create_user('og-c@example.com') as c \gset
insert into concierge.accounts (user_id, paid_features) values (:'a', true), (:'b', true), (:'c', true);

-- ─── settings ─────────────────────────────────────────────────────

select is(concierge.setting_int(k), v, k || ' is ' || v)
  from (values ('idea_ondemand_runs_per_day', 3), ('idea_ondemand_runs_per_day_total', 50),
               ('capture_reads_per_day', 30), ('capture_reads_per_day_total', 500),
               ('card_sessions_per_day', 5), ('card_sessions_per_day_total', 200)) s(k, v);

-- ─── on-demand idea runs (AC-15) ─────────────────────────────────

select tests.og_person(:'a') as a1 \gset
select tests.og_person(:'a') as a2 \gset
select tests.og_person(:'b') as b1 \gset
select tests.og_person(:'c') as c1 \gset

select is(tests.og_suggest(:'a', :'a1', :day), 'ok', 'first on-demand run starts');
select is(tests.og_suggest(:'a', :'a2', :day), 'ok', 'second, for another person, starts');
select is(tests.og_suggest(:'a', :'a1', :day), 'ok', 'third starts');
select is(tests.og_suggest(:'a', :'a2', :day), 'ondemand_limit', 'a fourth for the account is refused, whichever person');
select is((select count(*)::int from concierge.idea_runs where user_id = :'a' and round_id is null), 3,
          'the refused run wrote nothing, so it spends nothing');
select is(tests.og_suggest(:'b', :'b1', :day), 'ok', 'another account still has its own runs');
select is(tests.og_suggest(:'a', :'a1', (:day)::timestamptz + interval '1 day'), 'ok', 'the next UTC day starts again');
-- Runs that ended no_credit (our AI credit ran out first) spent nothing, so they don't count.
insert into concierge.idea_runs (user_id, person_id, round_id, started_at, finished_at, outcome)
select :'b', :'b1', null, (:day)::timestamptz - interval '1 hour', (:day)::timestamptz - interval '1 hour', 'no_credit'
  from generate_series(1, 3);
select is(tests.og_suggest(:'b', :'b1', :day), 'ok', 'runs that ended no_credit don''t use up the account''s runs');

-- The total: 50 on-demand runs today in all refuses everyone.
insert into concierge.idea_runs (user_id, person_id, round_id, started_at, finished_at)
select :'c', :'c1', null, (:day)::timestamptz + make_interval(hours => -10), (:day)::timestamptz
  from generate_series(1, 50 - (select count(*)::int from concierge.idea_runs
                                  where round_id is null and outcome is distinct from 'no_credit' and started_at >= date_trunc('day', (:day)::timestamptz at time zone 'UTC') at time zone 'UTC'
                                    and started_at < (date_trunc('day', (:day)::timestamptz at time zone 'UTC') at time zone 'UTC') + interval '1 day'));
select tests.create_user('og-d@example.com') as d \gset
insert into concierge.accounts (user_id, paid_features) values (:'d', true);
select tests.og_person(:'d') as d1 \gset
select is(tests.og_suggest(:'d', :'d1', :day), 'ondemand_total_limit', 'with 50 on-demand runs today in all, a new account is refused as the total');

-- A round's run isn't counted here (it has idea_round_runs_per_day).
select tests.og_round(:'a') as ra \gset
delete from concierge.gift_ideas where round_id = :'ra';
select isnt((select refusal from concierge.start_idea_run(:'a', (select person_id from concierge.gift_rounds where id = :'ra'), :'ra', :day)),
            'ondemand_limit', 'a round''s run is never refused by the on-demand cap');

-- A missing limit stops the run, never allows it.
delete from concierge.app_settings where key = 'idea_ondemand_runs_per_day';
select throws_ok(format('select concierge.start_idea_run(%L, %L, null, %L)', :'b', :'b1', :day),
                 'P0001', null, 'a missing on-demand limit raises');
insert into concierge.app_settings (key, value, description) values ('idea_ondemand_runs_per_day', '3', 'restored');

-- ─── card-page visits (AC-17) ────────────────────────────────────

-- Today's visits by anyone else count toward the total, so the fill below tops up from them.
\set today 'date_trunc(''day'', now() at time zone ''UTC'') at time zone ''UTC'''
select is(concierge.reserve_card_session(:'a'), 'ok', 'visit ' || n) from generate_series(1, 5) n;
select is(concierge.reserve_card_session(:'a'), 'user_limit', 'the sixth visit today is refused for the account');
select is((select count(*)::int from concierge.card_session_starts where user_id = :'a'), 5, 'and reserves nothing');
select is(concierge.reserve_card_session(:'b'), 'ok', 'another account still gets its visits');
insert into concierge.card_session_starts (user_id)
select :'c' from generate_series(1, concierge.setting_int('card_sessions_per_day_total') - (select count(*)::int from concierge.card_session_starts where created_at >= :today));
select is(concierge.reserve_card_session(:'d'), 'total_limit', 'with card_sessions_per_day_total visits today in all, everyone is refused');
update concierge.card_session_starts set created_at = now() - interval '1 day' where user_id = :'a';
select is(concierge.reserve_card_session(:'a'), 'ok', 'yesterday''s visits don''t count');
delete from concierge.app_settings where key = 'card_sessions_per_day_total';
select throws_ok(format('select concierge.reserve_card_session(%L)', :'b'), 'P0001', null, 'a missing visit limit raises');
insert into concierge.app_settings (key, value, description) values ('card_sessions_per_day_total', '200', 'restored');

-- ─── capture reads (AC-25) ───────────────────────────────────────

insert into concierge.capture_reads (user_id) select :'a' from generate_series(1, 29);
select is(concierge.take_capture_read(:'a'), 'ok', 'the 30th read today is allowed');
select is(concierge.take_capture_read(:'a'), 'user_limit', 'the 31st is refused');
select is((select count(*)::int from concierge.capture_reads where user_id = :'a'), 30, 'and takes no place');
select is(concierge.take_capture_read(:'b'), 'ok', 'another account still reads');
insert into concierge.capture_reads (user_id)
select :'c' from generate_series(1, 500 - (select count(*)::int from concierge.capture_reads where created_at >= :today));
select is(concierge.take_capture_read(:'d'), 'total_limit', 'with 500 reads today in all, everyone is refused');

-- ─── privacy (T26) ───────────────────────────────────────────────

select tests.act_as(:'b');
select is(concierge.take_capture_read(:'b'), 'total_limit', 'a signed-in buyer takes their own reads');
select throws_ok(format('select concierge.take_capture_read(%L)', :'a'), '42501', null, 'but never another buyer''s');
select throws_ok(format('select concierge.reserve_card_session(%L)', :'b'), '42501', null, 'card visits are reserved by the server only');
select is((select count(*)::int from concierge.card_session_starts where user_id <> :'b'), 0, 'a buyer sees no one else''s visits');
select is((select count(*)::int from concierge.capture_reads where user_id <> :'b'), 0, 'a buyer sees no one else''s reads');
select is((select count(*)::int from concierge.capture_reads), 1, 'but sees their own');
select throws_ok(format('insert into concierge.capture_reads (user_id) values (%L)', :'b'), '42501', null, 'a buyer can''t add a read');
select throws_ok(format('insert into concierge.card_session_starts (user_id) values (%L)', :'b'), '42501', null, 'or a visit');
select throws_ok('delete from concierge.capture_reads', '42501', null, 'or delete one to start over');
select tests.act_as_anon();
select throws_ok(format('select concierge.take_capture_read(%L)', :'b'), '42501', null, 'a signed-out visitor can''t take a read');
select throws_ok('select count(*) from concierge.card_session_starts', '42501', null, 'or read the visits');
select tests.reset_role();
select tests.act_as_server();
select is(concierge.take_capture_read(:'d'), 'total_limit', 'the server takes reads for any buyer');
select tests.reset_role();

-- An account without paid features takes no place, so free accounts can't use up the day's reads.
select tests.create_user('og-free@example.com') as f \gset
select tests.act_as_server();
select is(concierge.take_capture_read(:'f'), 'not_paid', 'an account without paid features is refused');
select tests.reset_role();
select is((select count(*)::int from concierge.capture_reads where user_id = :'f'), 0, 'and takes no place');
select tests.act_as(:'f');
select is(concierge.take_capture_read(:'f'), 'not_paid', 'from the browser too');
select tests.reset_role();

-- ─── housekeeping ────────────────────────────────────────────────

insert into concierge.capture_reads (user_id, created_at) values (:'d', now() - interval '3 days');
insert into concierge.card_session_starts (user_id, created_at) values (:'d', now() - interval '3 days');
select ok(concierge.prune_limit_rows() >= 2, 'the daily prune drops rows older than two days');
select is((select count(*)::int from concierge.capture_reads where created_at < now() - interval '2 days'), 0, 'no old reads left');
select ok((select count(*) from concierge.card_session_starts) > 0, 'and today''s visits are kept');

-- ─── a removed card ends a held card gift as card_needed (AC-6) ──

select tests.create_user('og-card@example.com') as k \gset
insert into concierge.accounts (user_id, paid_features, buyer_phone, funding_mode, stripe_customer_id, stripe_payment_method_id)
values (:'k', true, '5555550100', 'connect', 'cus_og', 'pm_og');
select tests.og_round(:'k') as rk \gset
select is(tests.og_approve(:'rk'), 1, 'a card gift is approved and held');
select is(concierge.remove_card(:'k'), 'ok', 'the buyer removes their card');
-- Without a card the account has no paid features (worked out from the card elsewhere; the flag here).
update concierge.accounts set paid_features = false where user_id = :'k';
select is(tests.og_place(:'rk'), 0, 'nothing is placed');
select is(tests.og_state(:'rk'), 'failed/card_needed', 'the held card gift ends card_needed, not not_allowed');

-- A wallet order still meets the paid gate first.
select tests.create_user('og-wallet@example.com') as w \gset
insert into concierge.accounts (user_id, funding_mode, paid_features, buyer_phone, zinc_connected_at, zinc_api_key_secret_id, zinc_env)
values (:'w', 'zinc_wallet', true, '5555550101', now(), gen_random_uuid(), 'test');
select tests.og_round(:'w') as rw \gset
select tests.og_approve(:'rw');
update concierge.accounts set paid_features = false where user_id = :'w';
select tests.og_place(:'rw');
select is(tests.og_state(:'rw'), 'held/not_allowed', 'a wallet order without paid features is held not_allowed, as before');

select * from finish();
rollback;
