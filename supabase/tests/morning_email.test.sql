-- One email a morning (T129): a round step's email waits on its own round_sends row (held_at,
-- held_batch, claimed_at), and release_held_send gives a refused one back to the next tick.
begin;
\ir _helpers.psql
select plan(17);

select tests.create_user('morning-buyer@example.com', 'Buyer') as a \gset
insert into public.people (user_id, name, relationship) values (:'a', 'Jimmy', 'friend') returning id as person \gset
insert into concierge.occasions (user_id, person_id, kind) values (:'a', :'person', 'christmas') returning id as occasion \gset
insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline,
                                   budget_cents, status, next_action_at, locked_until)
values (:'a', :'person', :'occasion', 2030, current_date + 20, current_date + 14, 5000, 'awaiting_approval',
        now() + interval '5 days', now() + interval '10 minutes')
returning id as round, locked_until as lock \gset

-- ─── the hold columns ─────────────────────────────────────────────────────
select col_is_null('concierge', 'round_sends', 'held_at', 'held_at is nullable');
select col_is_null('concierge', 'round_sends', 'held_batch', 'held_batch is nullable');
select col_is_null('concierge', 'round_sends', 'claimed_at', 'claimed_at is nullable');
select col_type_is('concierge', 'round_sends', 'held_batch', 'uuid', 'held_batch is a uuid');
select ok(not has_table_privilege('authenticated', 'concierge.round_sends', 'select'), 'a signed-in user still can''t read round_sends');

-- ─── release_held_send ─────────────────────────────────────────────────────
insert into concierge.round_sends (round_id, user_id, step, held_at, held_batch, claimed_at)
values (:'round', :'a', 'reminder_1', now(), '00000000-0000-0000-0000-00000000000b', now());

select is(concierge.release_held_send(:'round', 'reminder_1', '00000000-0000-0000-0000-00000000000c'), false,
  'another batch''s id releases nothing');
select ok(exists (select 1 from concierge.round_sends where round_id = :'round' and step = 'reminder_1'), '... and the row stays');
select ok((select next_action_at from concierge.gift_rounds where id = :'round') > now() + interval '1 day', '... and the round isn''t made due');

select is(concierge.release_held_send(:'round', 'reminder_1', '00000000-0000-0000-0000-00000000000b'), true,
  'its own batch releases the row');
select ok(not exists (select 1 from concierge.round_sends where round_id = :'round' and step = 'reminder_1'), '... the key is forgotten');
select ok((select next_action_at from concierge.gift_rounds where id = :'round') <= now(), '... and the round is due now, so the next tick sends it');

-- A row whose job never ran (held, never claimed) is released with a null batch (the stuck runbook).
update concierge.gift_rounds set next_action_at = now() + interval '5 days' where id = :'round';
insert into concierge.round_sends (round_id, user_id, step, held_at) values (:'round', :'a', 'reminder_2', now() - interval '2 hours');
select is(concierge.release_held_send(:'round', 'reminder_2', '00000000-0000-0000-0000-00000000000b'), false,
  'a batch id doesn''t release an unclaimed row');
select is(concierge.release_held_send(:'round', 'reminder_2', null), true, 'a null batch releases an unclaimed row');
select ok((select next_action_at from concierge.gift_rounds where id = :'round') <= now(), '... and makes the round due');

-- ─── a rejection renames a held row and keeps its hold ───────────────────────
-- A paid buyer with a fact, so "None of these" searches again and renames what was sent.
update concierge.app_settings set value = '1' where key in ('round_engine_enabled', 'idea_engine_enabled', 'connect_enabled');
insert into concierge.accounts (user_id, paid_features, funding_mode, buyer_phone, stripe_customer_id, stripe_payment_method_id)
values (:'a', true, 'connect', '5555550100', 'cus_test', 'pm_test');
insert into concierge.profile_facts (user_id, person_id, category, value, source)
values (:'a', :'person', 'interest', 'Fishing', 'note');
insert into concierge.gift_ideas (user_id, round_id, person_id, title, retailer, retailer_product_id, price_cents, est_total_cents,
                                  handling_days_max, delivery_days_min, delivery_days_max, rank, status)
values (:'a', :'round', :'person', 'Fly rod', 'amazon', 'MORNING-A', 4000, 4500, 2, 3, 5, 1, 'proposed');
insert into concierge.round_sends (round_id, user_id, step, held_at) values (:'round', :'a', 'heads_up', now());
select concierge.runs_after_rejection(:'round', '[]'::jsonb, now(), false) as more \gset
select concierge.reject_round_ideas(:'round', :'a', :'lock', 'not_style', null, '[]', :'more', false);
select isnt((select held_at from concierge.round_sends where round_id = :'round' and step = 'heads_up@1'), null,
  'the renamed heads_up@1 keeps held_at, so the morning job drops it');

-- ─── the settings ─────────────────────────────────────────────────────────
select is(concierge.setting_int('morning_email_enabled'), 1, 'morning_email_enabled is on');
select is(array[concierge.setting_int('morning_email_wait_minutes'), concierge.setting_int('morning_email_stuck_minutes')],
  array[15, 60], 'the wait is 15 minutes and the stuck alert 60');

select * from finish();
rollback;
