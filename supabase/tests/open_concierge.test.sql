-- The concierge open to everyone: access and paid features worked out from the saved card, who
-- may ask about whom, turning access off, and the storage caps by card.
begin;
\ir _helpers.psql
select plan(45);

select tests.create_user('a@example.com') as a \gset
select tests.create_user('b@example.com') as b \gset
select tests.create_user('c@example.com') as c \gset

-- A saved card, the way save_card leaves it.
create function tests.oc_card(p_user uuid, p_mode text default 'connect')
returns void language sql as $$
  insert into concierge.accounts (user_id, funding_mode, stripe_customer_id, stripe_payment_method_id)
  values (p_user, p_mode, 'cus_' || p_user, 'pm_' || p_user)
  on conflict (user_id) do update set funding_mode = p_mode, stripe_customer_id = 'cus_' || p_user,
                                      stripe_payment_method_id = 'pm_' || p_user;
$$;
create function tests.oc_no_card(p_user uuid)
returns void language sql as $$
  update concierge.accounts set stripe_payment_method_id = null where user_id = p_user;
$$;
create function tests.oc_open(p_value text)
returns void language sql as $$
  update concierge.app_settings set value = p_value::jsonb where key = 'concierge_open';
$$;

-- ─── Settings ────────────────────────────────────────────────────────────────

select is(concierge.setting_int('concierge_open'), 0, 'the concierge starts closed: switching it on is a setting');
select is(concierge.setting_int('storage_files_per_paid_account'), 500, 'card holders keep 500 files');
select is(concierge.setting_int('storage_files_per_account'), 100, 'everyone else keeps 100');

select is_definer('concierge', 'has_concierge_access', array['uuid']);
select is_definer('concierge', 'has_paid_features', array['uuid']);

-- ─── has_concierge_access (AC-2, AC-19) ──────────────────────────────────────

select tests.oc_open('1');
select tests.act_as(:'a');
select is(concierge.has_concierge_access(:'a'), true, 'AC-2: open, with no account row, is yes');
select tests.reset_role();
insert into concierge.accounts (user_id) values (:'a');
select tests.act_as(:'a');
select is(concierge.has_concierge_access(:'a'), true, 'AC-2: open, with the flag off, is yes');

select tests.reset_role();
select tests.oc_open('0');
select tests.act_as(:'a');
select is(concierge.has_concierge_access(:'a'), false, 'AC-19: closed, with no flag and no card, is no');
select tests.reset_role();
select tests.oc_card(:'a');
select tests.act_as(:'a');
select is(concierge.has_concierge_access(:'a'), true, 'AC-19: closed, a saved card keeps access');
select tests.reset_role();
select tests.oc_no_card(:'a');
update concierge.accounts set concierge_access = true where user_id = :'a';
select tests.act_as(:'a');
select is(concierge.has_concierge_access(:'a'), true, 'AC-19: closed, the account''s own flag keeps access');
select tests.reset_role();
update concierge.accounts set concierge_access = false where user_id = :'a';
-- A setting gone missing reads as closed.
delete from concierge.app_settings where key = 'concierge_open';
select tests.act_as(:'a');
select is(concierge.has_concierge_access(:'a'), false, 'no concierge_open setting reads as closed');
select tests.reset_role();
insert into concierge.app_settings (key, value, description) values ('concierge_open', '0', 'test');

-- ─── has_paid_features (AC-10, AC-11) ────────────────────────────────────────

select tests.act_as(:'b');
select is(concierge.has_paid_features(:'b'), false, 'no account row: no paid features');
select tests.reset_role();
insert into concierge.accounts (user_id) values (:'b');
select tests.act_as(:'b');
select is(concierge.has_paid_features(:'b'), false, 'no card: no paid features');
select tests.reset_role();
select tests.oc_card(:'b');
select tests.act_as(:'b');
select lives_ok(format('select concierge.has_paid_features(%L)', :'b'), 'AC-11: a signed-in user can ask about themselves');
select is(concierge.has_paid_features(:'b'), true, 'a saved card on connect is paid features');
select is(concierge.has_concierge_access(:'b'), true, 'and access');
select tests.reset_role();
select tests.oc_card(:'b', 'zinc_wallet');
select tests.act_as(:'b');
select is(concierge.has_paid_features(:'b'), false, 'a card on the wallet path is not');
select tests.reset_role();
select tests.oc_no_card(:'b');
update concierge.accounts set funding_mode = 'connect', paid_features = true where user_id = :'b';
select tests.act_as(:'b');
select is(concierge.has_paid_features(:'b'), true, 'AC-10: the admin flag, with no card, still is');
select tests.reset_role();
update concierge.app_settings set value = '0' where key = 'connect_enabled';
update concierge.accounts set paid_features = false where user_id = :'b';
select tests.oc_card(:'b');
select tests.act_as(:'b');
select is(concierge.has_paid_features(:'b'), true, 'card payments paused: a card holder keeps paid features');
select tests.reset_role();
select tests.oc_open('1');
select tests.oc_no_card(:'b');
select tests.act_as(:'b');
select is(concierge.has_paid_features(:'b'), false, 'the concierge open: access is not paid features');
select tests.reset_role();
select tests.oc_open('0');

-- ─── Who may ask about whom (AC-11, Q3) ──────────────────────────────────────

select tests.oc_card(:'b');
select tests.act_as(:'a');
select is(concierge.has_paid_features(:'b'), false, 'AC-11: another user''s id is no, while they have a card');
select is(concierge.has_concierge_access(:'b'), false, 'AC-11: and for access');
select tests.reset_role();
select tests.oc_open('1');
select tests.act_as(:'a');
select is(concierge.has_concierge_access(:'b'), false, 'even with the concierge open');
select tests.reset_role();
select tests.oc_open('0');
select is(concierge.has_paid_features(:'b'), true, 'no JWT (a database function, the tick) gets the answer');
select is(concierge.has_concierge_access(:'b'), true, 'for access too');
select tests.act_as_server();
select is(concierge.has_paid_features(:'b'), true, 'the server can ask about anyone');
select is(concierge.has_concierge_access(:'b'), true, 'for access too');
select tests.reset_role();
select tests.act_as_anon();
select throws_ok(format('select concierge.has_paid_features(%L)', :'b'), '42501', null, 'anon still cannot run the check');
select tests.reset_role();

-- ─── turn_off_concierge_access (AC-10) ───────────────────────────────────────

update concierge.accounts set concierge_access = true, paid_features = false where user_id = :'b';
select tests.oc_card(:'b');
select tests.act_as_server();
select throws_ok(format('select concierge.turn_off_concierge_access(%L)', :'b'), 'P0001', null,
  'access stays on while the account has a saved card');
select tests.reset_role();
select tests.oc_card(:'b', 'zinc_wallet');
select tests.act_as_server();
select throws_ok(format('select concierge.turn_off_concierge_access(%L)', :'b'), 'P0001', null,
  'and while the card is on the wallet path, as for access');
select tests.reset_role();
select tests.oc_no_card(:'b');
select tests.act_as_server();
select lives_ok(format('select concierge.turn_off_concierge_access(%L)', :'b'), 'with no card it can go');
select tests.reset_role();
select is((select concierge_access from concierge.accounts where user_id = :'b'), false, 'and it went');

-- ─── Storage caps by card (AC-18) ────────────────────────────────────────────

create function tests.oc_files(p_bucket text, p_owner uuid, p_count int) returns void language sql as $$
  insert into storage.objects (bucket_id, name, owner_id)
  select p_bucket, p_owner::text || '/seed/' || n || '.jpg', p_owner::text from generate_series(1, p_count) n;
$$;
create function tests.oc_add(p_bucket text, p_owner uuid, p_file text) returns void language sql as $$
  insert into storage.objects (bucket_id, name, owner_id) values (p_bucket, p_owner::text || '/' || p_file, p_owner::text);
$$;
grant execute on function tests.oc_add(text, uuid, text) to authenticated;

-- No card, with the concierge open: access no longer lifts the cap.
select tests.oc_open('1');
select tests.oc_files('person-photos', :'a', 99);
select tests.act_as(:'a');
select lives_ok(format($q$select tests.oc_add('person-photos', %L, '100.jpg')$q$, :'a'), 'no card: the 100th photo');
select throws_ok(format($q$select tests.oc_add('person-photos', %L, '101.jpg')$q$, :'a'), '42501', null,
  'AC-18: no card, the 101st photo is refused, access or not');

-- A saved card on connect: 500.
select tests.reset_role();
select tests.oc_card(:'a');
select tests.oc_files('captures', :'a', 499);
select tests.act_as(:'a');
select lives_ok(format($q$select tests.oc_add('person-photos', %L, '101.jpg')$q$, :'a'), 'a card: past 100');
select lives_ok(format($q$select tests.oc_add('captures', %L, '500.jpg')$q$, :'a'), 'a card: the 500th capture');
select throws_ok(format($q$select tests.oc_add('captures', %L, '501.jpg')$q$, :'a'), '42501', null,
  'AC-18: a card, the 501st is refused');

-- A card on the wallet path has no paid features, so 100.
select tests.reset_role();
select tests.oc_card(:'a', 'zinc_wallet');
select tests.act_as(:'a');
select throws_ok(format($q$select tests.oc_add('person-photos', %L, '102.jpg')$q$, :'a'), '42501', null,
  'a card on the wallet path keeps the 100 cap');

-- The admin flag: no cap.
select tests.reset_role();
update concierge.accounts set paid_features = true where user_id = :'a';
select tests.act_as(:'a');
select lives_ok(format($q$select tests.oc_add('captures', %L, '501.jpg')$q$, :'a'), 'AC-18: the admin flag, the 501st is allowed');
select is(concierge.may_store_file('captures'), true, 'and more after it');

-- A missing paid setting refuses a card holder past 100 rather than lets them through.
select tests.reset_role();
update concierge.accounts set paid_features = false where user_id = :'a';
select tests.oc_card(:'a');
delete from concierge.app_settings where key = 'storage_files_per_paid_account';
select tests.act_as(:'a');
select is(concierge.may_store_file('captures'), false, 'no paid setting, no upload past the cap');

-- Someone else's card doesn't open your folder.
select tests.reset_role();
insert into concierge.app_settings (key, value, description) values ('storage_files_per_paid_account', '500', 'test');
select tests.act_as(:'c');
select throws_ok(format($q$select tests.oc_add('captures', %L, 'x.jpg')$q$, :'a'), '42501', null,
  'a card does not open someone else''s folder');

-- Let in by the per-account flag, with no card and the concierge closed: still 100.
select tests.reset_role();
select tests.oc_open('0');
insert into concierge.accounts (user_id, concierge_access) values (:'c', true);
select tests.oc_files('person-photos', :'c', 99);
select tests.act_as(:'c');
select is(concierge.has_concierge_access(:'c'), true, 'the flag lets them in');
select lives_ok(format($q$select tests.oc_add('person-photos', %L, '100.jpg')$q$, :'c'), 'the flag, no card: the 100th photo');
select throws_ok(format($q$select tests.oc_add('person-photos', %L, '101.jpg')$q$, :'c'), '42501', null,
  'AC-18: the flag, no card, the 101st photo is refused');

select tests.reset_role();
select * from finish();
rollback;
