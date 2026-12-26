-- A week after an occasion, a list's claimed gifts move to its archive (planning
-- decision 73, ALL-230). make_reveal moves them in one transaction under the
-- list's lock; the archive keeps each gift's photo; a deleted claimer becomes
-- "Someone"; an undelivered concierge order holds its gift back.
begin;
\ir _helpers.psql
update concierge.app_settings set value = '1' where key = 'connect_enabled';
update concierge.app_settings s set value = v.value::jsonb
  from (values ('fee_part_ai_cents', '25'), ('fee_part_running_cents', '20'), ('zinc_fee_cents', '100'),
               ('card_fee_bps', '290'), ('card_fee_fixed_cents', '30')) v(key, value)
 where s.key = v.key;
select plan(52);

select tests.create_user('rv-owner@example.com', 'Olive') as owner \gset
select tests.create_user('rv-sam@example.com', 'Sam') as sam \gset
select tests.create_user('rv-ana@example.com', 'Ana') as ana \gset
select tests.create_user('rv-buyer@example.com', 'Bea') as buyer \gset
insert into concierge.accounts (user_id, paid_features, funding_mode, buyer_phone, stripe_customer_id, stripe_payment_method_id)
values (:'buyer', true, 'connect', '5555550100', 'cus_test', 'pm_test');

insert into lists.lists (owner_id, title) values (:'owner', 'Mine') returning id as list, share_token as token \gset
insert into lists.list_items (id, list_id, position, name, price_cents, has_photo) values
  ('aaaaaaaa-0000-4000-8000-000000000001', :'list', 0, 'Scarf', 3000, true),
  ('aaaaaaaa-0000-4000-8000-000000000002', :'list', 1, 'Book light', 2000, false),
  ('aaaaaaaa-0000-4000-8000-000000000003', :'list', 2, 'Late gift', 1500, false),
  ('aaaaaaaa-0000-4000-8000-000000000004', :'list', 3, 'Unclaimed', 1000, false),
  ('aaaaaaaa-0000-4000-8000-000000000005', :'list', 4, 'Ordered', 4000, false);
insert into lists.gift_claims (item_id, claimer_id, claimer_name, claimed_at) values
  ('aaaaaaaa-0000-4000-8000-000000000001', :'sam', 'Sam', '2026-12-10 12:00+00'),
  ('aaaaaaaa-0000-4000-8000-000000000002', null, 'Gran', '2026-12-11 12:00+00'),
  ('aaaaaaaa-0000-4000-8000-000000000003', :'ana', 'Ana', '2026-12-27 12:00+00');

-- A concierge order for the Ordered gift, shipped but not delivered.
select tests.act_as(:'buyer');
insert into public.people (name, relationship) values ('Olive', 'friend') returning id as p_olive \gset
select lists.link_person(:'token', :'p_olive');
select tests.reset_role();
insert into concierge.occasions (user_id, person_id, kind) values (:'buyer', :'p_olive', 'christmas') returning id as occ \gset
insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at)
values (:'buyer', :'p_olive', :'occ', 2026, '2026-12-25', '2026-12-18', 5000, 'ordered', now()) returning id as round \gset
insert into concierge.gift_ideas (user_id, round_id, title, price_cents, est_total_cents, rank, source, list_item_id, status)
values (:'buyer', :'round', 'Ordered', 4000, 4300, 1, 'list', 'aaaaaaaa-0000-4000-8000-000000000005', 'selected') returning id as idea \gset
insert into concierge.orders (user_id, round_id, idea_id, funding_mode, margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents, max_charge_cents, payment_method_id, max_price_cents, fee_cents, status, ship_to, ship_city, ship_state)
values (:'buyer', :'round', :'idea', 'connect', 45, 100, 290, 30, 99999, 'pm_test', 4500, 100, 'shipped', 'recipient', 'Dayton', 'OH') returning id as ord \gset
insert into lists.gift_claims (item_id, claimer_id, claimer_name, claimed_at, for_order)
values ('aaaaaaaa-0000-4000-8000-000000000005', :'buyer', 'Bea', '2026-12-05 12:00+00', true);

-- A gift Bea claimed by hand, then bought: the claim stays for_order = false, but the order holds it.
insert into lists.list_items (id, list_id, position, name, price_cents) values
  ('aaaaaaaa-0000-4000-8000-000000000009', :'list', 5, 'Claimed then bought', 2500);
insert into lists.gift_claims (item_id, claimer_id, claimer_name, claimed_at)
values ('aaaaaaaa-0000-4000-8000-000000000009', :'buyer', 'Bea', '2026-12-04 12:00+00');
insert into concierge.gift_ideas (user_id, round_id, title, price_cents, est_total_cents, rank, source, list_item_id, status)
values (:'buyer', :'round', 'Claimed then bought', 2500, 2800, 2, 'list', 'aaaaaaaa-0000-4000-8000-000000000009', 'selected') returning id as idea2 \gset
insert into concierge.orders (user_id, round_id, idea_id, funding_mode, margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents, max_charge_cents, payment_method_id, max_price_cents, fee_cents, status, ship_to, ship_city, ship_state)
values (:'buyer', :'round', :'idea2', 'connect', 45, 100, 290, 30, 99999, 'pm_test', 3000, 100, 'placed', 'recipient', 'Dayton', 'OH');

-- Lists to check, oldest last_cutoff first (a list never revealed first of all).
insert into lists.lists (owner_id, title, last_cutoff) values (:'sam', 'Sam''s', '2026-02-21') returning id as sam_list \gset
insert into lists.list_items (id, list_id, position, name, price_cents) values ('aaaaaaaa-0000-4000-8000-000000000010', :'sam_list', 0, 'Mug', 900);
insert into lists.gift_claims (item_id, claimer_id, claimer_name, claimed_at) values ('aaaaaaaa-0000-4000-8000-000000000010', null, 'Gran', '2026-12-01 12:00+00');
select tests.act_as_server();
select is((select array_agg(id order by n) from (select id, row_number() over () as n from lists.lists_to_reveal(10)) x where id in (:'list', :'sam_list')),
  array[:'list'::uuid, :'sam_list'::uuid], 'the list never revealed comes before one revealed in February');
select is((select count(*)::int from lists.lists_to_reveal(1)), 1, 'no more than the limit');
select tests.act_as(:'owner');
select throws_ok($$select * from lists.lists_to_reveal(10)$$, '42501', null, 'not callable by the signed-in role');
select tests.reset_role();

select updated_at::text as version from lists.lists where id = :'list' \gset

-- ─── Off switch ─────────────────────────────────────────────────────────────

select tests.act_as_server();
select is(lists.make_reveal(:'list', 'group', '2026-12-25', '2026-12-25', null, '2026-12-26 10:00+00', '{christmas}', false, null) ->> 'status',
  'none', 'AC-17: with the switch off nothing is revealed');
select tests.reset_role();
select is((select count(*)::int from lists.archived_gifts where list_id = :'list'), 0, 'AC-17: and nothing moved');
update concierge.app_settings set value = '1' where key = 'list_reveal_enabled';

-- ─── The Christmas reveal ───────────────────────────────────────────────────

select tests.act_as_server();
select lists.make_reveal(:'list', 'group', '2026-12-25', '2026-12-25', null, '2026-12-26 10:00+00', '{christmas}', false, null) as made \gset
select tests.reset_role();
select is(:'made'::jsonb ->> 'status', 'made', 'AC-1: the reveal is made');
select is((:'made'::jsonb ->> 'gifts')::int, 2, 'AC-1: two gifts claimed by the cutoff');
select is((select array_agg(name order by position) from lists.archived_gifts where list_id = :'list'), array['Scarf', 'Book light'], 'AC-1: they are in the archive');
select is((select count(*)::int from lists.list_items where id in ('aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000002')),
  0, 'AC-1: and off the live list');
select is((select count(*)::int from lists.gift_claims where item_id = 'aaaaaaaa-0000-4000-8000-000000000003'), 1, 'AC-5: a claim after the cutoff stays');
select is((select count(*)::int from lists.list_items where id = 'aaaaaaaa-0000-4000-8000-000000000004'), 1, 'an unclaimed gift stays');
select is((select count(*)::int from lists.list_items where id = 'aaaaaaaa-0000-4000-8000-000000000005'), 1, 'AC-15: an undelivered order holds its gift');
select is((select count(*)::int from lists.list_items where id = 'aaaaaaaa-0000-4000-8000-000000000009'), 1, 'AC-15: so does one claimed by hand, then bought');
select is((select last_cutoff::text from lists.lists where id = :'list'), '2026-12-25', 'last_cutoff moves to the cutoff');
select isnt((select updated_at::text from lists.lists where id = :'list'), :'version', 'the list version moves');

-- ─── Idempotent (AC-8) ──────────────────────────────────────────────────────

select tests.act_as_server();
select is(lists.make_reveal(:'list', 'group', '2026-12-25', '2026-12-25', null, '2026-12-26 10:00+00', '{christmas}', false, null) ->> 'status',
  'none', 'AC-8: a second run finds nothing left');
select tests.reset_role();
insert into lists.gift_claims (item_id, claimer_id, claimer_name, claimed_at)
values ('aaaaaaaa-0000-4000-8000-000000000004', :'ana', 'Ana', '2026-12-20 12:00+00');
select tests.act_as_server();
select is(lists.make_reveal(:'list', 'group', '2026-12-25', '2026-12-25', null, '2026-12-26 10:00+00', '{christmas}', false, null) ->> 'status',
  'exists', 'AC-8: a claim that turns up later finds the reveal made');
select tests.reset_role();
select is((select count(*)::int from lists.reveals where list_id = :'list'), 1, 'AC-8: one reveal');
select is((select count(*)::int from lists.gift_claims where item_id = 'aaaaaaaa-0000-4000-8000-000000000004'), 1, 'AC-8: and that claim stays live');
delete from lists.gift_claims where item_id = 'aaaaaaaa-0000-4000-8000-000000000004';

-- ─── Stale saves (AC-12) ────────────────────────────────────────────────────

select tests.act_as(:'owner');
select throws_ok(format($q$select lists.save_list_checked(%L, 'Mine', '[{"id": "aaaaaaaa-0000-4000-8000-000000000001", "name": "Scarf", "price_cents": 3000}]'::jsonb, %L)$q$, :'list', :'version'),
  'GL409', null, 'AC-12: a save from before the move is refused');
select updated_at::text as fresh from lists.lists where id = :'list' \gset
select lists.save_list_checked(:'list', 'Mine', '[
  {"id": "aaaaaaaa-0000-4000-8000-000000000001", "name": "Scarf", "price_cents": 3000},
  {"id": "aaaaaaaa-0000-4000-8000-000000000003", "name": "Late gift", "price_cents": 1500},
  {"id": "aaaaaaaa-0000-4000-8000-000000000004", "name": "Unclaimed", "price_cents": 1000},
  {"id": "aaaaaaaa-0000-4000-8000-000000000005", "name": "Ordered", "price_cents": 4000},
  {"id": "aaaaaaaa-0000-4000-8000-000000000009", "name": "Claimed then bought", "price_cents": 2500}
]'::jsonb, :'fresh');
select tests.reset_role();
select is((select count(*)::int from lists.list_items where id = 'aaaaaaaa-0000-4000-8000-000000000001'), 0,
  'AC-12: an archived gift never comes back, even with a fresh version');

-- ─── Reading the archive ────────────────────────────────────────────────────

select tests.act_as_anon();
select is(lists.get_shared_list(:'token') #>> '{archived,0,name}', 'Scarf', 'AC-11: a visitor sees the archive');
select is(lists.get_shared_list(:'token') #>> '{archived,0,from}', 'Sam', 'AC-11: with who it is from');
select is(lists.get_shared_list(:'token') #>> '{archived,0,year}', '2026', 'AC-11: and the year');
select tests.act_as(:'owner');
select is(lists.my_archive() #>> '{0,gifts,1,from}', 'Gran', 'the owner reads the archive');
select ok(lists.my_archive() #>> '{0,gifts,0,claimer_id}' is null, 'with no claimer ids (T42)');
select throws_ok('select count(*) from lists.archived_gifts', '42501', null, 'the owner can''t read the table directly');
select lists.mark_reveals_seen();
select tests.reset_role();
select isnt((select seen_at from lists.reveals where list_id = :'list' limit 1), null, 'AC-10: closing the pop-up marks it seen');
select tests.act_as(:'sam');
select is((select count(*)::int from lists.reveals), 0, 'a friend can''t read reveals');
select tests.reset_role();

-- ─── Photos (AC-13) and erasure (AC-14) ─────────────────────────────────────

update lists.photo_deletions set queued_at = now() - interval '1 day';
select is((select count(*)::int from lists.take_photo_deletions(100, interval '0')
            where take_photo_deletions = 'aaaaaaaa-0000-4000-8000-000000000001.jpg'), 0,
  'AC-13: cleanup never takes an archived gift''s photo');
delete from auth.users where id = :'sam';
select is((select claimer_name from lists.archived_gifts where id = 'aaaaaaaa-0000-4000-8000-000000000001'), 'Someone',
  'AC-14: a deleted claimer becomes Someone');

-- ─── The concierge's answers ────────────────────────────────────────────────

update concierge.orders set status = 'delivered' where id = :'ord';
select tests.act_as_server();
select is(lists.make_reveal(:'list', 'group', '2027-01-02', '2027-01-02', null, '2027-01-03 10:00+00', '{christmas}', false, null) ->> 'gifts',
  '2', 'AC-15: once delivered, the gift is revealed next time');
select tests.reset_role();
select is((select count(*)::int from lists.list_items where id = 'aaaaaaaa-0000-4000-8000-000000000009'), 1,
  'AC-15: the one bought after a hand claim is still held while its order is placed');
update concierge.orders set status = 'failed', resolved = false where id = :'ord';
select is((select count(*)::int from concierge.list_items_awaiting_delivery(
  jsonb_build_array(jsonb_build_object('item_id', 'aaaaaaaa-0000-4000-8000-000000000005', 'claimer_id', :'buyer')))), 1,
  'a failed order still being fixed holds its gift');
update concierge.orders set resolved = true where id = :'ord';
select is((select count(*)::int from concierge.list_items_awaiting_delivery(
  jsonb_build_array(jsonb_build_object('item_id', 'aaaaaaaa-0000-4000-8000-000000000005', 'claimer_id', :'buyer')))), 0,
  'a resolved failed order holds nothing');
select is((select count(*)::int from concierge.list_items_awaiting_delivery(
  jsonb_build_array(jsonb_build_object('item_id', 'aaaaaaaa-0000-4000-8000-000000000005', 'claimer_id', :'ana')))), 0,
  'only the claimer''s own order counts');

-- Valentine's: only the named friends' claims from Dec 26 to Feb 14.
insert into lists.list_items (id, list_id, position, name, price_cents) values
  ('aaaaaaaa-0000-4000-8000-000000000006', :'list', 6, 'Early', 1000),
  ('aaaaaaaa-0000-4000-8000-000000000007', :'list', 7, 'Rose', 1000),
  ('aaaaaaaa-0000-4000-8000-000000000008', :'list', 8, 'Sister', 1000);
insert into lists.gift_claims (item_id, claimer_id, claimer_name, claimed_at) values
  ('aaaaaaaa-0000-4000-8000-000000000006', :'buyer', 'Bea', '2026-12-20 12:00+00'),
  ('aaaaaaaa-0000-4000-8000-000000000007', :'buyer', 'Bea', '2027-01-20 12:00+00'),
  ('aaaaaaaa-0000-4000-8000-000000000008', null, 'Sis', '2027-01-25 12:00+00');
select tests.act_as_server();
select throws_ok($$select lists.make_reveal(gen_random_uuid(), 'valentines', '2027-02-14', '2027-02-14', null, '2027-02-15 10:00+00', '{valentines_day}', false, null)$$,
  '22023', null, 'a Valentine''s reveal needs its friends named');
select is(lists.make_reveal(:'list', 'valentines', '2027-02-14', '2027-02-14', '2026-12-26 10:00+00', '2027-02-15 10:00+00',
  '{valentines_day}', false, array[:'buyer']::uuid[]) ->> 'gifts', '1', 'AC-6, AC-6b: only the friend''s claim since Christmas');
select tests.reset_role();
select is((select count(*)::int from lists.list_items where id in ('aaaaaaaa-0000-4000-8000-000000000006', 'aaaaaaaa-0000-4000-8000-000000000008')), 2,
  'AC-6: the December claim and the sister''s stay');
select is((select last_cutoff::text from lists.lists where id = :'list'), '2027-01-02', 'a Valentine''s reveal leaves last_cutoff alone');

-- linked_people: linked back only when the owner follows a list the buyer owns.
select tests.act_as_server();
select is((select linked_back from lists.linked_people(:'list') where buyer_id = :'buyer'), false, 'not linked back yet');
select tests.reset_role();
insert into lists.lists (owner_id, title) values (:'buyer', 'Bea''s') returning id as bea_list, share_token as bea_token \gset
select tests.act_as(:'owner');
insert into public.people (name, relationship) values ('Bea', 'partner') returning id as p_bea \gset
select lists.link_person(:'bea_token', :'p_bea');
select tests.act_as_server();
select is((select linked_back from lists.linked_people(:'list') where buyer_id = :'buyer'), true, 'linked back once the owner follows Bea''s list');
select is((select count(*)::int from lists.linked_people(:'list')), 1, 'one linked person');
select tests.reset_role();
update lists.lists set share_token = gen_random_uuid() where id = :'bea_list';
select tests.act_as_server();
select is((select linked_back from lists.linked_people(:'list') where buyer_id = :'buyer'), false, 'a new share token ends the link back');
select tests.reset_role();

-- A reveal shortly before Valentine's Day holds back the partner's claims since Christmas.
select tests.create_user('rv-hold@example.com', 'Hal') as hal \gset
insert into lists.lists (owner_id, title) values (:'hal', 'Hal''s') returning id as hal_list \gset
insert into lists.list_items (id, list_id, position, name, price_cents) values
  ('bbbbbbbb-0000-4000-8000-000000000001', :'hal_list', 0, 'Partner at Christmas', 1000),
  ('bbbbbbbb-0000-4000-8000-000000000002', :'hal_list', 1, 'Partner in January', 1000),
  ('bbbbbbbb-0000-4000-8000-000000000003', :'hal_list', 2, 'Friend in January', 1000);
insert into lists.gift_claims (item_id, claimer_id, claimer_name, claimed_at) values
  ('bbbbbbbb-0000-4000-8000-000000000001', :'ana', 'Ana', '2026-12-20 12:00+00'),
  ('bbbbbbbb-0000-4000-8000-000000000002', :'ana', 'Ana', '2027-01-20 12:00+00'),
  ('bbbbbbbb-0000-4000-8000-000000000003', null, 'Jo', '2027-01-21 12:00+00');
select tests.act_as_server();
select is(lists.make_reveal(:'hal_list', 'group', '2026-12-25', '2027-02-01', null, '2027-02-02 10:00+00', '{christmas,birthday}', false, null,
  array[:'ana']::uuid[], '2026-12-26 10:00+00') ->> 'gifts', '2', 'everyone''s claims and the partner''s Christmas one are revealed');
select tests.reset_role();
select is((select count(*)::int from lists.list_items where id = 'bbbbbbbb-0000-4000-8000-000000000002'), 1,
  'the partner''s January claim waits for Valentine''s Day');
select is((select last_cutoff::text from lists.lists where id = :'hal_list'), '2027-02-01', 'last_cutoff still moves to the group''s cutoff');

-- AC-20: the launch numbers count archived claims too.
select is((concierge.launch_numbers('2028-01-01') #>> '{gifts_claimed,total}')::int,
  (select count(*)::int from lists.gift_claims) + (select count(*)::int from lists.archived_gifts),
  'AC-20: claims include archived ones');

-- A birthday's save date can't be backdated, and saving it unchanged keeps it (planning decision 73).
select tests.reset_role();
select tests.create_user('rv-bday@example.com', 'Bo') as bo \gset
select tests.act_as(:'bo');
insert into public.account_birthdays (user_id, month, day, updated_at) values (:'bo', 3, 1, '2000-01-01');
select tests.reset_role();
select ok((select updated_at > now() - interval '1 minute' from public.account_birthdays where user_id = :'bo'),
  'a new birthday is stamped now, whatever the insert says');
update public.account_birthdays set updated_at = '2026-01-01' where user_id = :'bo';
select tests.act_as(:'bo');
insert into public.account_birthdays (user_id, month, day) values (:'bo', 3, 1)
  on conflict (user_id) do update set month = excluded.month, day = excluded.day;
select tests.reset_role();
select is((select updated_at::date::text from public.account_birthdays where user_id = :'bo'), '2026-01-01',
  'saving the same birthday again keeps when it was set');
select tests.act_as(:'bo');
update public.account_birthdays set updated_at = '2000-01-01' where user_id = :'bo';
select tests.reset_role();
select is((select updated_at::date::text from public.account_birthdays where user_id = :'bo'), '2026-01-01',
  'the save date can''t be backdated');
select tests.act_as(:'bo');
update public.account_birthdays set day = 2 where user_id = :'bo';
select tests.reset_role();
select ok((select updated_at > now() - interval '1 minute' from public.account_birthdays where user_id = :'bo'),
  'changing the date stamps it now');

select * from finish();
rollback;
