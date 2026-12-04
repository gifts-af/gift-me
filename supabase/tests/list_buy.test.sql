-- Buying a gift straight from someone's list (T104): the counted price checks, the
-- single-use check id, buy_list_gift's one transaction (a new round or another gift on
-- an existing one), its refusals, approve_round's list_buy branch, and the ways out of a
-- failed gift that has company.
begin;
\ir _helpers.psql
select plan(126);

-- The figures below were written for fee parts of 65 + 35 cents (margin_cents 100); pinned so
-- a later change to the settings doesn't move them.
update concierge.app_settings set value = '65' where key = 'fee_part_ai_cents';
update concierge.app_settings set value = '35' where key = 'fee_part_running_cents';

-- ─── settings, seeded off ──────────────────────────────────────────────────────
select is(
  (select array_agg(key || '=' || (value #>> '{}') order by key) from concierge.app_settings
    where key in ('list_buy_enabled', 'list_buy_checks_per_day', 'list_buy_checks_per_day_total', 'list_buy_check_minutes')),
  array['list_buy_check_minutes=30', 'list_buy_checks_per_day=20', 'list_buy_checks_per_day_total=200', 'list_buy_enabled=0'],
  'the four settings are seeded, the switch off');

update concierge.app_settings set value = '1' where key in ('zinc_ordering_enabled', 'connect_enabled', 'list_buy_enabled');

select tests.create_user('lb-buyer@example.com', 'Aaron') as u \gset
insert into concierge.accounts (user_id, paid_features, buyer_phone, funding_mode, stripe_customer_id, stripe_payment_method_id)
values (:'u', true, '5555550100', 'connect', 'cus_1', 'pm_1');
select tests.create_user('lb-wallet@example.com', 'Wally') as w \gset
insert into concierge.accounts (user_id, funding_mode, paid_features, buyer_phone, zinc_connected_at, zinc_api_key_secret_id, zinc_env)
values (:'w', 'zinc_wallet', true, '5555550101', now(), gen_random_uuid(), 'test');
select tests.create_user('lb-other@example.com', 'Olive') as other \gset
select tests.create_user('lb-jen@example.com', 'Jennifer') as jen \gset
insert into lists.lists (owner_id, title) values (:'jen', 'Jen''s list') returning id as list_id, share_token as token \gset

create function tests.lb_today() returns date language sql as $$ select (now() at time zone 'utc')::date; $$;

-- A gift on Jen's list.
create function tests.lb_item(p_name text) returns uuid language sql as $$
  insert into lists.list_items (list_id, position, name, price_cents, product_url)
  select l.id, (select count(*)::int from lists.list_items where list_id = l.id), p_name, 1000, 'https://www.amazon.com/dp/B0CB'
    from lists.lists l where l.title = 'Jen''s list'
  returning id;
$$;

-- A person of p_user linked to Jen's list, with a birthday p_days from today.
create function tests.lb_person(p_user uuid, p_days int default 40)
returns table (person_id uuid, occasion_id uuid) language plpgsql as $$
declare v_person uuid; v_occasion uuid; v_date date := tests.lb_today() + p_days;
begin
  insert into public.people (user_id, name, relationship) values (p_user, 'Jen', 'friend') returning id into v_person;
  insert into lists.person_links (person_id, buyer_id, list_id, share_token)
  select v_person, p_user, l.id, l.share_token from lists.lists l where l.title = 'Jen''s list';
  insert into concierge.occasions (user_id, person_id, kind, month, day)
  values (p_user, v_person, 'birthday', extract(month from v_date)::int, extract(day from v_date)::int)
  returning id into v_occasion;
  return query select v_person, v_occasion;
end $$;

-- The round dates planRoundStart gives an occasion p_days out (7 planning days, a
-- 2-day buffer, 28 lead days).
create function tests.lb_dates(p_days int default 40) returns jsonb language sql as $$
  select jsonb_build_object('occasion_year', extract(year from d)::int, 'occasion_date', d,
                            'ship_by_deadline', d - 9, 'start_date', greatest(tests.lb_today(), d - 37),
                            'late', tests.lb_today() > d - 37)
    from (select tests.lb_today() + p_days as d) x;
$$;

-- Today's quote for the list gift.
create function tests.lb_idea() returns jsonb language sql as $$
  select jsonb_build_object('title', 'Cookie butter', 'retailer', 'amazon', 'product_url', 'https://www.amazon.com/dp/B0CB',
                            'retailer_product_id', 'B0CB', 'offer_id', 'offer-new', 'seller_name', 'Amazon', 'first_party', true,
                            'price_cents', 1000, 'est_shipping_cents', 0, 'est_tax_cents', 80, 'est_total_cents', 1180,
                            'goods_cents', 1080, 'handling_days_max', 1, 'delivery_days_min', 2, 'delivery_days_max', 3,
                            'arrive_by', tests.lb_today() + 5, 'image_url', 'https://m.media-amazon.com/x.jpg', 'over_budget', false);
$$;

-- An order element with today's launch fees.
create function tests.lb_order(p_max int default 1188) returns jsonb language sql as $$
  select jsonb_build_object('max_price_cents', p_max, 'fee_cents', 100, 'ship_to', 'recipient', 'address_source', 'own',
                            'gift_message', 'Happy birthday',
                            'address', jsonb_build_object('recipient_first_name', 'Jen', 'recipient_last_name', 'Allen',
                                                          'address_line1', '12 Oak St', 'city', 'Dayton', 'state', 'OH',
                                                          'zip', '45402', 'country', 'US'),
                            'margin_cents', 100, 'zinc_fee_cents', 100, 'card_fee_bps', 290, 'card_fee_fixed_cents', 30);
$$;

create function tests.lb_charge(p_max int default 1188) returns int language sql as $$
  select concierge.card_charge_cents(p_max, 100, 100, 290, 30);
$$;

-- A check as Buy then Buy now leave it: taken, shown (M and the product the page showed),
-- and used. The shown M is the order's own charge unless given.
create function tests.lb_check(p_user uuid, p_item uuid, p_shown int default null, p_product text default 'B0CB')
returns uuid language plpgsql as $$
declare v_id uuid := (concierge.take_list_buy_check(p_user, p_item) ->> 'check_id')::uuid;
begin
  perform concierge.show_list_buy_check(p_user, v_id, coalesce(p_shown, tests.lb_charge()), 'amazon', p_product);
  perform concierge.use_list_buy_check(p_user, p_item, v_id);
  return v_id;
end $$;

-- buy_list_gift with the fixtures.
create function tests.lb_call(p_user uuid, p_person uuid, p_occasion uuid, p_item uuid, p_days int default 40,
                              p_shown int default null, p_round jsonb default null, p_product text default 'B0CB',
                              p_order jsonb default '{}')
returns jsonb language sql as $$
  select concierge.buy_list_gift(p_user, p_person, p_occasion, p_item, tests.lb_check(p_user, p_item, p_shown, p_product),
                                 coalesce(p_round, tests.lb_dates(p_days)), tests.lb_idea(), tests.lb_order() || p_order, now());
$$;

create function tests.lb_sql(p_user uuid, p_person uuid, p_occasion uuid, p_item uuid, p_days int default 40,
                             p_shown int default null, p_round jsonb default null, p_product text default 'B0CB',
                             p_order jsonb default '{}')
returns text language sql as $$
  select format('select tests.lb_call(%L, %L, %L, %L, %L, %L, %L, %L, %L)', p_user, p_person, p_occasion, p_item, p_days, p_shown,
                p_round, p_product, p_order);
$$;

-- An existing round for the occasion, as the tick makes it (dates of tests.lb_dates).
create function tests.lb_round(p_user uuid, p_person uuid, p_occasion uuid, p_status text, p_days int default 40)
returns uuid language sql as $$
  insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline,
                                     budget_cents, status, next_action_at, approved_at)
  select p_user, p_person, p_occasion, (d ->> 'occasion_year')::int, (d ->> 'occasion_date')::date,
         (d ->> 'ship_by_deadline')::date, 3000, p_status::concierge.round_status, now(),
         case when p_status = 'ordered' then '2026-01-01T00:00:00Z'::timestamptz end
    from (select tests.lb_dates(p_days) as d) x
  returning id;
$$;

-- A round gift chosen from the round screen: a generated idea and its order.
create function tests.lb_round_order(p_round uuid, p_status text, p_mode text default 'connect', p_title text default 'Cake tester')
returns uuid language plpgsql as $$
declare v_user uuid := (select user_id from concierge.gift_rounds where id = p_round); v_idea uuid; v_order uuid;
begin
  insert into concierge.gift_ideas (user_id, round_id, title, price_cents, est_total_cents, goods_cents, rank, source, status)
  values (v_user, p_round, p_title, 1800, 2044, 1944, 1, 'generated', 'selected') returning id into v_idea;
  insert into concierge.orders (user_id, round_id, idea_id, funding_mode, max_price_cents, fee_cents, status, hold_reason,
                                ship_to, ship_city, ship_state, margin_cents, zinc_fee_cents, card_fee_bps,
                                card_fee_fixed_cents, max_charge_cents, payment_method_id)
  values (v_user, p_round, v_idea, p_mode, 2100, 100, p_status, case when p_status = 'held' then 'retry' end,
          'recipient', 'Dayton', 'OH',
          case when p_mode = 'connect' then 100 end, case when p_mode = 'connect' then 100 end,
          case when p_mode = 'connect' then 290 end, case when p_mode = 'connect' then 30 end,
          case when p_mode = 'connect' then 2400 end, case when p_mode = 'connect' then 'pm_1' end)
  returning id into v_order;
  return v_order;
end $$;

create function tests.lb_list_order(p_round uuid) returns concierge.orders language sql as $$
  select * from concierge.orders where round_id = p_round and list_buy order by created_at desc, (status = 'failed') limit 1;
$$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

-- ─── who can touch it ──────────────────────────────────────────────────────────
select has_column('concierge', 'orders', 'list_buy', 'orders.list_buy');
select col_default_is('concierge', 'orders', 'list_buy', 'false', 'an order is a round order unless marked');
select is((select relrowsecurity from pg_class where oid = 'concierge.list_buy_checks'::regclass), true,
  'row level security is on for list_buy_checks');
select table_privs_are('concierge', 'list_buy_checks', 'authenticated', array[]::text[], 'signed-in people can''t touch the checks');
select table_privs_are('concierge', 'list_buy_checks', 'anon', array[]::text[], 'visitors can''t touch the checks');
select ok(not exists (
    select 1 from unnest(array['concierge.take_list_buy_check(uuid, uuid)',
                               'concierge.show_list_buy_check(uuid, uuid, integer, text, text, text, integer, integer)',
                               'concierge.use_list_buy_check(uuid, uuid, uuid)',
                               'concierge.reissue_list_buy_check(uuid, uuid)',
                               'concierge.buy_list_gift(uuid, uuid, uuid, uuid, uuid, jsonb, jsonb, jsonb, timestamptz)',
                               'concierge.approve_round_orders(uuid, uuid, timestamptz, jsonb, boolean)']) f,
                  unnest(array['public', 'anon', 'authenticated']) r
     where has_function_privilege(r, f, 'execute')),
  'nobody signed in, no visitor and not public can call any of the new functions');
select ok(has_function_privilege('service_role', 'concierge.take_list_buy_check(uuid, uuid)', 'execute')
          and has_function_privilege('service_role', 'concierge.show_list_buy_check(uuid, uuid, integer, text, text, text, integer, integer)', 'execute')
          and has_function_privilege('service_role', 'concierge.use_list_buy_check(uuid, uuid, uuid)', 'execute')
          and has_function_privilege('service_role', 'concierge.reissue_list_buy_check(uuid, uuid)', 'execute')
          and has_function_privilege('service_role', 'concierge.buy_list_gift(uuid, uuid, uuid, uuid, uuid, jsonb, jsonb, jsonb, timestamptz)', 'execute'),
  'the server can call the check and buy functions');
select ok(not has_function_privilege('service_role', 'concierge.approve_round_orders(uuid, uuid, timestamptz, jsonb, boolean)', 'execute'),
  'nobody can call the inner approval directly, so list_buy comes only from buy_list_gift');
select ok(has_column_privilege('authenticated', 'concierge.orders', 'list_buy', 'select')
          and not has_column_privilege('authenticated', 'concierge.orders', 'list_buy', 'update'),
  'signed-in buyers can read the mark on their orders (the round page), never set it');

-- ─── the counted price checks: 20 a person, 200 in all, a day ───────────────────
select tests.lb_item('Cookie butter') as i_k \gset
select tests.lb_item('Other gift') as i_k2 \gset
select tests.act_as_server();
select concierge.take_list_buy_check(:'u', :'i_k') as k1 \gset
select tests.reset_role();
select is((:'k1'::jsonb) ->> 'ok', 'true', 'Buy''s price check is taken');
select is((select array[user_id::text, list_item_id::text, lookups::text, coalesce(shown_max_cents::text, '-'), coalesce(used_at::text, '-')]
             from concierge.list_buy_checks where id = ((:'k1'::jsonb) ->> 'check_id')::uuid),
  array[:'u', :'i_k', '1', '-', '-'], 'it records the user, the list gift and one lookup, nothing shown or used yet');

select tests.create_user('lb-busy@example.com') as busy \gset
select tests.create_user('lb-old@example.com') as old \gset
insert into concierge.list_buy_checks (user_id, list_item_id, created_at)
select :'busy', :'i_k', now() - interval '1 hour' from generate_series(1, 20);
insert into concierge.list_buy_checks (user_id, list_item_id, created_at)
select :'old', :'i_k', now() - interval '25 hours' from generate_series(1, 20);
insert into concierge.list_buy_checks (user_id, list_item_id, created_at) values (:'old', :'i_k', now() - interval '3 days');
insert into concierge.list_buy_checks (user_id, list_item_id, created_at) values (:'busy', :'i_k', now() - interval '50 hours');
select is(concierge.take_list_buy_check(:'busy', :'i_k'), '{"ok": false, "reason": "user_limit"}'::jsonb,
  'the 21st lookup in a day is refused');
select is((select count(*)::int from concierge.list_buy_checks where user_id = :'busy'), 20, 'a refused check isn''t recorded');
select is(concierge.take_list_buy_check(:'old', :'i_k') ->> 'ok', 'true', 'lookups from more than a day ago don''t count');
select is((select count(*)::int from concierge.list_buy_checks where created_at < now() - interval '2 days'), 0,
  'everyone''s rows older than 2 days are deleted by the call that counts (T42)');
select is((select count(*)::int from concierge.list_buy_checks where user_id = :'old' and created_at < now() - interval '1 day'), 20,
  'rows from yesterday stay until they are 2 days old');

-- Buy now's lookup counts too: a check taken at 19 can't be used once the day reaches 20.
delete from concierge.list_buy_checks where id = (select id from concierge.list_buy_checks where user_id = :'busy' limit 1);
select (concierge.take_list_buy_check(:'busy', :'i_k') ->> 'check_id') as kb \gset
select concierge.show_list_buy_check(:'busy', :'kb', 1461, 'amazon', 'B0CB');
select throws_ok(format('select concierge.use_list_buy_check(%L, %L, %L)', :'busy', :'i_k', :'kb'),
  'P0001', 'use_list_buy_check: user_limit', 'Buy now''s lookup is refused at the daily limit');
select is((select array[lookups::text, coalesce(used_at::text, '-')] from concierge.list_buy_checks where id = :'kb'),
  array['1', '-'], 'and the refused check is neither counted again nor used');

select tests.create_user('lb-filler@example.com') as filler \gset
insert into concierge.list_buy_checks (user_id, list_item_id, created_at)
select :'filler', :'i_k', now() - interval '1 minute'
  from generate_series(1, 200 - (select sum(lookups)::int from concierge.list_buy_checks where created_at >= now() - interval '1 day'));
select is(concierge.take_list_buy_check(:'u', :'i_k'), '{"ok": false, "reason": "total_limit"}'::jsonb,
  'past 200 lookups in a day across everyone, nobody gets one');
select concierge.show_list_buy_check(:'u', ((:'k1'::jsonb) ->> 'check_id')::uuid, 1461, 'amazon', 'B0CB');
select throws_ok(format('select concierge.use_list_buy_check(%L, %L, %L)', :'u', :'i_k', (:'k1'::jsonb) ->> 'check_id'),
  'P0001', 'use_list_buy_check: total_limit', 'nor Buy now''s');
delete from concierge.list_buy_checks where user_id in (:'filler', :'busy', :'old');

-- ─── show and use: the check id works once, for its own user and gift, for 30 minutes ─
select ((:'k1'::jsonb) ->> 'check_id') as k1_id \gset
select is((select array[shown_max_cents::text, retailer, retailer_product_id] from concierge.list_buy_checks where id = :'k1_id'),
  array['1461', 'amazon', 'B0CB'], 'showing saves M and the product the page showed');
select lives_ok(format('select concierge.show_list_buy_check(%L, %L, 1461, ''amazon'', ''B0CB'')', :'u', :'k1_id'),
  'showing the same figures again changes nothing');
select throws_ok(format('select concierge.show_list_buy_check(%L, %L, 2000, ''amazon'', ''B0CB'')', :'u', :'k1_id'),
  'P0001', 'show_list_buy_check: check', 'a shown M can''t be changed afterwards');
select is(concierge.use_list_buy_check(:'u', :'i_k', :'k1_id'), 1461, 'using the check gives back the M it showed');
select is((select array[(used_at is not null)::text, lookups::text] from concierge.list_buy_checks where id = :'k1_id'),
  array['true', '2'], 'and marks it used, counting Buy now''s lookup');
select throws_ok(format('select concierge.use_list_buy_check(%L, %L, %L)', :'u', :'i_k', :'k1_id'),
  'P0001', 'use_list_buy_check: check', 'a used check is refused');

-- After price_changed: a fresh check for the new figures, not counted again.
select concierge.reissue_list_buy_check(:'u', :'k1_id') as k1_new \gset
select is((select array[user_id::text, list_item_id::text, lookups::text, coalesce(shown_max_cents::text, '-'), coalesce(used_at::text, '-')]
             from concierge.list_buy_checks where id = :'k1_new'),
  array[:'u', :'i_k', '0', '-', '-'], 'a reissued check is the same user''s and gift''s, unused and uncounted');
select ok((select reissued_at is not null from concierge.list_buy_checks where id = :'k1_id'), 'the old check is marked reissued');
select throws_ok(format('select concierge.reissue_list_buy_check(%L, %L)', :'u', :'k1_id'),
  'P0001', 'reissue_list_buy_check: check', 'a check is reissued only once');
select throws_ok(format('select concierge.reissue_list_buy_check(%L, %L)', :'other', :'k1_id'),
  'P0001', 'reissue_list_buy_check: check', 'another user''s check isn''t reissued');
select throws_ok(format('select concierge.reissue_list_buy_check(%L, %L)', :'u', :'k1_new'),
  'P0001', 'reissue_list_buy_check: check', 'a check not used yet isn''t reissued');

select (concierge.take_list_buy_check(:'u', :'i_k') ->> 'check_id') as k2 \gset
select concierge.show_list_buy_check(:'u', :'k2', 1461, 'amazon', 'B0CB');
select (concierge.take_list_buy_check(:'u', :'i_k') ->> 'check_id') as k4 \gset
select throws_ok(format('select concierge.show_list_buy_check(%L, %L, 1461, ''amazon'', ''B0CB'')', :'other', :'k4'),
  'P0001', 'show_list_buy_check: check', 'another user''s check can''t be shown');
update concierge.list_buy_checks set created_at = now() - interval '31 minutes' where id = :'k4';
select throws_ok(format('select concierge.show_list_buy_check(%L, %L, 1461, ''amazon'', ''B0CB'')', :'u', :'k4'),
  'P0001', 'show_list_buy_check: check', 'an expired check can''t be shown');
select throws_ok(format('select concierge.use_list_buy_check(%L, %L, %L)', :'other', :'i_k', :'k2'),
  'P0001', 'use_list_buy_check: check', 'another user''s check is refused');
select throws_ok(format('select concierge.use_list_buy_check(%L, %L, %L)', :'u', :'i_k2', :'k2'),
  'P0001', 'use_list_buy_check: check', 'a check for another gift is refused');
update concierge.list_buy_checks set created_at = now() - interval '31 minutes' where id = :'k2';
select throws_ok(format('select concierge.use_list_buy_check(%L, %L, %L)', :'u', :'i_k', :'k2'),
  'P0001', 'use_list_buy_check: check', 'a check 31 minutes old is refused');
select (concierge.take_list_buy_check(:'u', :'i_k') ->> 'check_id') as k3 \gset
select throws_ok(format('select concierge.use_list_buy_check(%L, %L, %L)', :'u', :'i_k', :'k3'),
  'P0001', 'use_list_buy_check: check', 'a check that never showed a price is refused');
select throws_ok(format('select concierge.use_list_buy_check(%L, %L, %L)', :'u', :'i_k', gen_random_uuid()),
  'P0001', 'use_list_buy_check: check', 'an unknown check id is refused');
select is((select used_at is null from concierge.list_buy_checks where id = :'k2'), true, 'a refused check isn''t marked used');

-- The buys below take many checks; the limits aren't what they test.
update concierge.app_settings set value = '100000' where key in ('list_buy_checks_per_day', 'list_buy_checks_per_day_total');

-- ─── a new round, created and bought in one step ─────────────────────────────────
select * from tests.lb_person(:'u') \gset d_
insert into concierge.budgets (user_id, person_id, occasion_kind, amount_cents) values (:'u', :'d_person_id', 'birthday', 3000);
select tests.lb_item('Biscoff spread') as i_d \gset
select tests.act_as_server();
select concierge.buy_list_gift(:'u', :'d_person_id', :'d_occasion_id', :'i_d', tests.lb_check(:'u', :'i_d'), tests.lb_dates(),
                               tests.lb_idea(), tests.lb_order(), now()) as d_res \gset
select tests.reset_role();
select (:'d_res'::jsonb ->> 'round_id') as d_round, (:'d_res'::jsonb ->> 'lock') as d_lock,
       (:'d_res'::jsonb ->> 'order_id') as d_order \gset
select is((select count(*)::int from concierge.gift_rounds where person_id = :'d_person_id'), 1, 'one round is created');
select is(
  (select array[r.occasion_year::text, r.occasion_date::text, r.ship_by_deadline::text, r.budget_cents::text,
                r.status::text, r.attention_reason, (r.locked_until = :'d_lock'::timestamptz)::text, (r.approved_at is not null)::text]
     from concierge.gift_rounds r where r.id = :'d_round'),
  array[(tests.lb_dates() ->> 'occasion_year'), (tests.lb_dates() ->> 'occasion_date'), (tests.lb_dates() ->> 'ship_by_deadline'),
        '3000', 'needs_attention', 'retry', 'true', 'true'],
  'with planRoundStart''s dates, the round_candidates budget, leased to this request, its status from its held order');
select is(
  (select array[i.source, i.list_item_id::text, i.status, i.person_id::text] from concierge.gift_ideas i
    join concierge.orders o on o.idea_id = i.id where o.id = :'d_order'),
  array['list', :'i_d', 'selected', :'d_person_id'], 'the list gift is saved as the round''s list idea');
select is(
  (select array[o.list_buy::text, o.status, o.hold_reason, o.funding_mode, o.max_charge_cents::text, o.max_price_cents::text]
     from concierge.orders o where o.id = :'d_order'),
  array['true', 'held', 'retry', 'connect', tests.lb_charge()::text, '1188'],
  'one list_buy card order, held for placing');
select is(lists.claim_holder(:'i_d', :'u'), 'mine', 'the approval claims the gift on the list');
select is((select count(*)::int from concierge.orders where round_id = :'d_round'), 1, 'and only one order');

-- Two Buy nows: the same occasion again finds its lease held; the same gift for another occasion is bought already.
select tests.lb_item('Mug') as i_d2 \gset
select throws_ok(tests.lb_sql(:'u', :'d_person_id', :'d_occasion_id', :'i_d2'),
  'P0001', 'buy_list_gift: busy', 'a second Buy now on the same occasion while the first holds its lease is busy');
insert into concierge.occasions (user_id, person_id, kind, month, day)
values (:'u', :'d_person_id', 'anniversary', extract(month from tests.lb_today() + 50)::int, extract(day from tests.lb_today() + 50)::int)
returning id as d_anniv \gset
select throws_ok(tests.lb_sql(:'u', :'d_person_id', :'d_anniv', :'i_d', 50),
  'P0001', 'buy_list_gift: already_bought', 'the same gift for another occasion is already bought');
select is((select count(*)::int from concierge.gift_rounds where person_id = :'d_person_id'), 1,
  'and the refused buy left no round for the other occasion');

-- ─── a check buys once; a second tap after the first is placed is already bought ───
select * from tests.lb_person(:'u') \gset dt_
select tests.lb_item('Double tap') as i_dt \gset
select tests.lb_check(:'u', :'i_dt') as dt_check \gset
select concierge.buy_list_gift(:'u', :'dt_person_id', :'dt_occasion_id', :'i_dt', :'dt_check', tests.lb_dates(),
                               tests.lb_idea(), tests.lb_order(), now()) as dt_res \gset
select is((select max_charge_cents from concierge.orders where id = (:'dt_res'::jsonb ->> 'order_id')::uuid),
  (select shown_max_cents from concierge.list_buy_checks where id = :'dt_check'), 'a charge of exactly the M shown is bought');
select ok((select bought_at is not null from concierge.list_buy_checks where id = :'dt_check'), 'the check is marked bought');
update concierge.orders set status = 'placed', hold_reason = null where id = (:'dt_res'::jsonb ->> 'order_id')::uuid;
select concierge.reconcile_round((:'dt_res'::jsonb ->> 'round_id')::uuid);
select concierge.release_round((:'dt_res'::jsonb ->> 'round_id')::uuid, (:'dt_res'::jsonb ->> 'lock')::timestamptz);
select throws_ok(format('select concierge.buy_list_gift(%L, %L, %L, %L, %L, %L, %L, %L, now())', :'u', :'dt_person_id',
                        :'dt_occasion_id', :'i_dt', :'dt_check', tests.lb_dates(), tests.lb_idea(), tests.lb_order()),
  'P0001', 'buy_list_gift: check', 'a check that already bought is refused');
select throws_ok(format('select concierge.reissue_list_buy_check(%L, %L)', :'u', :'dt_check'),
  'P0001', 'reissue_list_buy_check: check', 'a check that already bought isn''t reissued');
select throws_ok(tests.lb_sql(:'u', :'dt_person_id', :'dt_occasion_id', :'i_dt'),
  'P0001', 'buy_list_gift: already_bought', 'a second tap on the same gift and occasion, lease given back, is already bought');

-- ─── the card checks come back as codes ──────────────────────────────────────────
select * from tests.lb_person(:'u') \gset fc_
select tests.lb_item('Fee gift') as i_fc \gset
select throws_ok(tests.lb_sql(:'u', :'fc_person_id', :'fc_occasion_id', :'i_fc', 40, null, null, 'B0CB', '{"margin_cents": 99}'),
  'P0001', 'buy_list_gift: fees_changed', 'fees that changed between Buy and Buy now are refused');
update concierge.app_settings set value = '0' where key = 'connect_enabled';
select throws_ok(tests.lb_sql(:'u', :'fc_person_id', :'fc_occasion_id', :'i_fc'),
  'P0001', 'buy_list_gift: connect_off', 'refused while card payments are off');
update concierge.app_settings set value = '1' where key = 'connect_enabled';
select tests.create_user('lb-nocard@example.com', 'Nora') as nc \gset
insert into concierge.accounts (user_id, paid_features, buyer_phone, funding_mode) values (:'nc', true, '5555550102', 'connect');
select * from tests.lb_person(:'nc') \gset nc_
select throws_ok(tests.lb_sql(:'nc', :'nc_person_id', :'nc_occasion_id', :'i_fc'),
  'P0001', 'buy_list_gift: no_card', 'refused with no saved card');

-- ─── a new round's budget: round_candidates' rule, in one place ─────────────────
select * from tests.lb_person(:'u') \gset bg_
insert into concierge.budget_defaults (user_id, relationship, base_amount_cents) values (:'u', 'friend', 2500)
on conflict do nothing;
select is(concierge.occasion_budget_cents(:'bg_occasion_id'),
  (select base_amount_cents from concierge.budget_defaults where user_id = :'u' and relationship = 'friend'),
  'with no budget of the person''s own, the relationship''s default');
insert into concierge.budgets (user_id, person_id, occasion_kind, amount_cents) values (:'u', :'bg_person_id', 'any', 2700);
select is(concierge.occasion_budget_cents(:'bg_occasion_id'), 2700, 'the person''s budget for any occasion comes first');
insert into concierge.budgets (user_id, person_id, occasion_kind, amount_cents) values (:'u', :'bg_person_id', 'birthday', 2900);
select is(concierge.occasion_budget_cents(:'bg_occasion_id'), 2900, 'and the occasion''s own budget before that');
select is((select budget_cents from concierge.round_candidates(tests.lb_today()) where occasion_id = :'bg_occasion_id'), 2900,
  'round_candidates gives the same budget');
select ok(not has_function_privilege('anon', 'concierge.occasion_budget_cents(uuid)', 'execute')
          and not has_function_privilege('authenticated', 'concierge.occasion_budget_cents(uuid)', 'execute')
          and not has_function_privilege('public', 'concierge.occasion_budget_cents(uuid)', 'execute'),
  'only the database''s own functions read it');

-- ─── claimed between Buy and Buy now: nothing left behind ─────────────────────────
select * from tests.lb_person(:'u') \gset c_
select tests.lb_item('Claimed gift') as i_c \gset
insert into lists.gift_claims (item_id, claimer_id, claimer_name) values (:'i_c', :'other', 'Olive');
select throws_ok(tests.lb_sql(:'u', :'c_person_id', :'c_occasion_id', :'i_c'),
  'P0001', 'buy_list_gift: claimed', 'someone else''s claim refuses the buy');
select is((select count(*)::int from concierge.gift_rounds where person_id = :'c_person_id'), 0,
  'the round it created is rolled back with the rest');

-- ─── the tick made the round first: the buy lands on it ───────────────────────────
select * from tests.lb_person(:'u') \gset t_
select tests.lb_round(:'u', :'t_person_id', :'t_occasion_id', 'scheduled') as t_round \gset
select tests.lb_item('Tick gift') as i_t \gset
select is(tests.lb_call(:'u', :'t_person_id', :'t_occasion_id', :'i_t') ->> 'round_id', :'t_round',
  'a round the tick already created is used, not a second one');
select is((select count(*)::int from concierge.orders where round_id = :'t_round' and list_buy), 1, 'with the list gift ordered on it');

-- A lease held by someone else (an idea run, the tick, another tab): busy.
select * from tests.lb_person(:'u') \gset l_
select tests.lb_round(:'u', :'l_person_id', :'l_occasion_id', 'awaiting_approval') as l_round \gset
update concierge.gift_rounds set locked_until = now() + interval '5 minutes' where id = :'l_round';
select tests.lb_item('Leased gift') as i_l \gset
select throws_ok(tests.lb_sql(:'u', :'l_person_id', :'l_occasion_id', :'i_l'),
  'P0001', 'buy_list_gift: busy', 'a round leased to someone else is busy');

-- needs_address with no order: bought.
select * from tests.lb_person(:'u') \gset na_
select tests.lb_round(:'u', :'na_person_id', :'na_occasion_id', 'needs_address') as na_round \gset
select tests.lb_item('Address gift') as i_na \gset
select lives_ok(tests.lb_sql(:'u', :'na_person_id', :'na_occasion_id', :'i_na'), 'a round waiting on an address takes a list buy');

-- ─── an ordered round gains a second gift ─────────────────────────────────────────
select * from tests.lb_person(:'u') \gset h_
select tests.lb_round(:'u', :'h_person_id', :'h_occasion_id', 'ordered') as h_round \gset
select tests.lb_round_order(:'h_round', 'placed') as h_first \gset
select tests.lb_item('Second gift') as i_h \gset
select tests.lb_call(:'u', :'h_person_id', :'h_occasion_id', :'i_h') as h_res \gset
select is((select count(*)::int from concierge.orders where round_id = :'h_round'), 2, 'the round has two orders');
select is((select array[status, max_price_cents::text, list_buy::text] from concierge.orders where id = :'h_first'),
  array['placed', '2100', 'false'], 'the first gift is untouched');
select is((select list_buy from concierge.orders where id = (:'h_res'::jsonb ->> 'order_id')::uuid), true, 'the new order is list_buy');

-- The ship-by day closes it as any round with several gifts: placed gifts carry on.
update concierge.orders set status = 'placed', hold_reason = null where id = (:'h_res'::jsonb ->> 'order_id')::uuid;
select concierge.reconcile_round(:'h_round');
select is(concierge.cancel_held(:'h_round', 'deadline')::text, 'ordered', 'the close with a placed list_buy gift ends ordered');
select is((select array_agg(status order by list_buy) from concierge.orders where round_id = :'h_round'),
  array['placed', 'placed'], 'and both gifts carry on');

-- ─── refusals: nothing bought, nothing written ─────────────────────────────────────
create function tests.lb_refused(p_user uuid, p_status text, p_order_status text default null, p_mode text default 'connect')
returns text language plpgsql as $$
declare v_person uuid; v_occasion uuid; v_round uuid; v_item uuid := tests.lb_item('Refused gift');
begin
  select person_id, occasion_id into v_person, v_occasion from tests.lb_person(p_user);
  v_round := tests.lb_round(p_user, v_person, v_occasion, p_status);
  if p_order_status is not null then
    perform tests.lb_round_order(v_round, p_order_status, p_mode);
  end if;
  return tests.lb_sql(p_user, v_person, v_occasion, v_item);
end $$;

select throws_ok(tests.lb_refused(:'u', 'ordered', 'held'), 'P0001', 'buy_list_gift: busy', 'busy while the other gift is held');
select throws_ok(tests.lb_refused(:'u', 'ordered', 'placing'), 'P0001', 'buy_list_gift: busy', 'busy while the other gift is being placed');
select throws_ok(tests.lb_refused(:'u', 'needs_attention', 'unconfirmed'), 'P0001', 'buy_list_gift: busy',
  'busy while the other gift is unconfirmed');
select throws_ok(tests.lb_refused(:'u', 'generating'), 'P0001', 'buy_list_gift: generating', 'refused while ideas are being found');
select throws_ok(tests.lb_refused(:'u', 'delivered', 'delivered'), 'P0001', 'buy_list_gift: arrived', 'refused once the gift arrived');
select throws_ok(tests.lb_refused(:'u', 'complete', 'delivered'), 'P0001', 'buy_list_gift: arrived', 'refused on a complete round');
select throws_ok(tests.lb_refused(:'u', 'skipped'), 'P0001', 'buy_list_gift: closed', 'refused on a skipped round');
select throws_ok(tests.lb_refused(:'u', 'ordered', 'placed', 'zinc_wallet'), 'P0001', 'buy_list_gift: wallet',
  'refused next to a live wallet order: a round never mixes how it''s paid');
select * from tests.lb_person(:'w') \gset w_
select tests.lb_item('Wallet buyer gift') as i_w \gset
select throws_ok(tests.lb_sql(:'w', :'w_person_id', :'w_occasion_id', :'i_w'), 'P0001', 'buy_list_gift: wallet',
  'a wallet buyer can''t buy from a list');

-- A closed round (the ship-by close already ran).
select * from tests.lb_person(:'u') \gset cl_
select tests.lb_round(:'u', :'cl_person_id', :'cl_occasion_id', 'ordered') as cl_round \gset
select tests.lb_round_order(:'cl_round', 'placed');
update concierge.gift_rounds set closed_at = now() where id = :'cl_round';
select tests.lb_item('Closed gift') as i_cl \gset
select throws_ok(tests.lb_sql(:'u', :'cl_person_id', :'cl_occasion_id', :'i_cl'), 'P0001', 'buy_list_gift: closed',
  'refused on a closed round');

-- The existing round's own ship-by day.
select * from tests.lb_person(:'u') \gset ps_
select tests.lb_round(:'u', :'ps_person_id', :'ps_occasion_id', 'awaiting_approval') as ps_round \gset
update concierge.gift_rounds set ship_by_deadline = tests.lb_today() where id = :'ps_round';
select tests.lb_item('Late gift') as i_ps \gset
select throws_ok(tests.lb_sql(:'u', :'ps_person_id', :'ps_occasion_id', :'i_ps'), 'P0001', 'buy_list_gift: past_ship_by',
  'refused on the round''s ship-by day');

-- Not the buyer's person, or not that person's occasion, or an occasion switched off.
select * from tests.lb_person(:'other') \gset op_
select tests.lb_item('Foreign gift') as i_op \gset
select throws_ok(tests.lb_sql(:'u', :'op_person_id', :'op_occasion_id', :'i_op'), 'P0001', 'buy_list_gift: not_yours',
  'refused for another user''s person');
select * from tests.lb_person(:'u') \gset x_
select * from tests.lb_person(:'u') \gset y_
select throws_ok(tests.lb_sql(:'u', :'x_person_id', :'y_occasion_id', :'i_op'), 'P0001', 'buy_list_gift: not_yours',
  'refused for an occasion of another person');
update concierge.occasions set enabled = false where id = :'x_occasion_id';
select throws_ok(tests.lb_sql(:'u', :'x_person_id', :'x_occasion_id', :'i_op'), 'P0001', 'buy_list_gift: not_yours',
  'refused for an occasion that is switched off');
-- The list stops being shared with the person.
delete from lists.person_links where person_id = :'y_person_id';
select throws_ok(tests.lb_sql(:'u', :'y_person_id', :'y_occasion_id', :'i_op'), 'P0001', 'buy_list_gift: not_shared',
  'refused once the list is no longer shared');

-- Dates that aren't the occasion's next round.
select * from tests.lb_person(:'u') \gset bd_
select tests.lb_item('Dated gift') as i_bd \gset
select throws_ok(tests.lb_sql(:'u', :'bd_person_id', :'bd_occasion_id', :'i_bd', 40, null,
                              tests.lb_dates() || jsonb_build_object('occasion_date', tests.lb_today() + 41)),
  'P0001', 'buy_list_gift: bad_dates', 'refused for a date that isn''t the occasion''s next one');
select throws_ok(tests.lb_sql(:'u', :'bd_person_id', :'bd_occasion_id', :'i_bd', 40, null,
                              tests.lb_dates() || jsonb_build_object('ship_by_deadline', tests.lb_today())),
  'P0001', 'buy_list_gift: bad_dates', 'refused for a ship-by day that isn''t after today');
select throws_ok(tests.lb_sql(:'u', :'bd_person_id', :'bd_occasion_id', :'i_bd', 40, null,
                              tests.lb_dates() || jsonb_build_object('start_date', tests.lb_today() + 32)),
  'P0001', 'buy_list_gift: bad_dates', 'refused for a start date after the ship-by day');
select throws_ok(tests.lb_sql(:'u', :'bd_person_id', :'bd_occasion_id', :'i_bd', 40, null,
                              tests.lb_dates() || jsonb_build_object('occasion_year', extract(year from tests.lb_today())::int + 3)),
  'P0001', 'buy_list_gift: bad_dates', 'refused for a year that isn''t the date''s');

-- The switch.
update concierge.app_settings set value = '0' where key = 'list_buy_enabled';
select throws_ok(tests.lb_sql(:'u', :'bd_person_id', :'bd_occasion_id', :'i_bd'), 'P0001', 'buy_list_gift: off',
  'refused with list_buy_enabled 0');
update concierge.app_settings set value = '1' where key = 'list_buy_enabled';
select is((select count(*)::int from concierge.gift_rounds where person_id = :'bd_person_id'), 0, 'no refusal left a round');

-- Over the "Most you'll pay" that was shown.
select * from tests.lb_person(:'u') \gset m_
select tests.lb_item('Pricey gift') as i_m \gset
select throws_ok(tests.lb_sql(:'u', :'m_person_id', :'m_occasion_id', :'i_m', 40, tests.lb_charge() - 1),
  'P0001', 'buy_list_gift: price_changed', 'a card charge above the M shown is refused');
select is((select count(*)::int from concierge.gift_rounds where person_id = :'m_person_id'), 0, '... and leaves nothing behind');
select is(lists.claim_holder(:'i_m', :'u'), 'none', '... not even the claim');

-- The approval's own refusals come back as one of buy_list_gift's codes.
select throws_ok(tests.lb_sql(:'u', :'m_person_id', :'m_occasion_id', :'i_m', 40, null, null, 'B0CB',
                              jsonb_build_object('address_source', 'shared', 'address_owner_id', :'other')),
  'P0001', 'buy_list_gift: address_changed', 'a shared address from someone the person isn''t linked to is refused by code');

-- Not the product the Buy page showed.
select throws_ok(tests.lb_sql(:'u', :'m_person_id', :'m_occasion_id', :'i_m', 40, null, null, 'B0OTHER'),
  'P0001', 'buy_list_gift: changed', 'a quote for another product than the one shown is refused');
-- A check Buy now never used, or another gift's.
select throws_ok(format('select concierge.buy_list_gift(%L, %L, %L, %L, %L, %L, %L, %L, now())', :'u', :'m_person_id', :'m_occasion_id',
                        :'i_m', (concierge.take_list_buy_check(:'u', :'i_m') ->> 'check_id'), tests.lb_dates(), tests.lb_idea(), tests.lb_order()),
  'P0001', 'buy_list_gift: check', 'a check Buy now hasn''t used is refused');
select throws_ok(format('select concierge.buy_list_gift(%L, %L, %L, %L, %L, %L, %L, %L, now())', :'u', :'m_person_id', :'m_occasion_id',
                        :'i_m', tests.lb_check(:'u', :'i_k2'), tests.lb_dates(), tests.lb_idea(), tests.lb_order()),
  'P0001', 'buy_list_gift: check', 'another gift''s check is refused');

-- ─── the round's own idea for the gift ─────────────────────────────────────────────
-- A rejected one is put back on offer with every quote field from today's quote.
select * from tests.lb_person(:'u') \gset j_
select tests.lb_round(:'u', :'j_person_id', :'j_occasion_id', 'awaiting_approval') as j_round \gset
select tests.lb_item('Rejected gift') as i_j \gset
insert into concierge.gift_ideas (user_id, round_id, person_id, title, retailer, product_url, retailer_product_id, offer_id,
                                  seller_name, first_party, price_cents, est_shipping_cents, est_tax_cents, est_total_cents,
                                  goods_cents, handling_days_max, delivery_days_min, delivery_days_max, arrive_by, rank,
                                  source, list_item_id, status)
values (:'u', :'j_round', :'j_person_id', 'Old name', 'target', 'https://old.example.com/x', 'OLD', 'offer-old',
        'Old seller', false, 900, 50, 40, 1090, 990, 4, 5, 9, tests.lb_today() + 12, 3, 'list', :'i_j', 'rejected')
returning id as j_idea \gset
select tests.lb_call(:'u', :'j_person_id', :'j_occasion_id', :'i_j') as j_res \gset
select is((select idea_id from concierge.orders where id = (:'j_res'::jsonb ->> 'order_id')::uuid), :'j_idea'::uuid,
  'the round''s own idea for the gift is reused');
select is(
  (select array[price_cents, est_shipping_cents, est_tax_cents, est_total_cents, goods_cents, handling_days_max,
                delivery_days_min, delivery_days_max]::text[]
          || array[offer_id, seller_name, retailer_product_id, arrive_by::text, first_party::text, status,
                   title, retailer, product_url, coalesce(image_url, '-')]
     from concierge.gift_ideas where id = :'j_idea'),
  array['1000', '0', '80', '1180', '1080', '1', '2', '3', 'offer-new', 'Amazon', 'B0CB', (tests.lb_today() + 5)::text, 'true', 'selected',
        'Cookie butter', 'amazon', 'https://www.amazon.com/dp/B0CB', 'https://m.media-amazon.com/x.jpg'],
  'with every field from the list and the quote overwritten, from rejected to bought');
select is((select count(*)::int from concierge.gift_ideas where round_id = :'j_round'), 1, 'no second idea for the gift');

-- A selected one is refused (T81's once rule).
select * from tests.lb_person(:'u') \gset k_
select tests.lb_round(:'u', :'k_person_id', :'k_occasion_id', 'awaiting_approval') as k_round \gset
select tests.lb_item('Selected gift') as i_sel \gset
insert into concierge.gift_ideas (user_id, round_id, title, price_cents, est_total_cents, rank, source, list_item_id, status)
values (:'u', :'k_round', 'Cookie butter', 900, 1090, 1, 'list', :'i_sel', 'selected');
select throws_ok(tests.lb_sql(:'u', :'k_person_id', :'k_occasion_id', :'i_sel'), 'P0001', 'buy_list_gift: replaced',
  'a round idea already selected for the gift is refused (T81''s once rule)');

-- ─── approve_round: the round screen keeps one approval per round ─────────────────
select * from tests.lb_person(:'u') \gset ar_
select tests.lb_round(:'u', :'ar_person_id', :'ar_occasion_id', 'awaiting_approval') as ar_round \gset
update concierge.gift_rounds set locked_until = now() + interval '10 minutes' where id = :'ar_round';
select tests.lb_round_order(:'ar_round', 'placed');
insert into concierge.gift_ideas (user_id, round_id, title, price_cents, est_total_cents, goods_cents, rank, source, status)
values (:'u', :'ar_round', 'Mug', 1500, 1700, 1600, 2, 'generated', 'proposed') returning id as ar_idea \gset
select throws_ok(format('select * from concierge.approve_round(%L, %L, %L, %L)', :'ar_round', :'u',
                        (select locked_until from concierge.gift_rounds where id = :'ar_round'),
                        jsonb_build_array(tests.lb_order() || jsonb_build_object('idea_id', :'ar_idea'))),
  'P0001', 'approve_round: round already has a live order', 'the unmarked approval still refuses a round with a live order');
-- The list_buy branch takes one list gift only.
select throws_ok(format('select * from concierge.approve_round_orders(%L, %L, %L, %L, true)', :'ar_round', :'u',
                        (select locked_until from concierge.gift_rounds where id = :'ar_round'),
                        jsonb_build_array(tests.lb_order() || jsonb_build_object('idea_id', :'ar_idea'))),
  'P0001', 'approve_round: list_buy takes one list gift', 'list_buy refuses a generated idea');

-- ─── a failed list gift's ways out ───────────────────────────────────────────────
-- Alone on the round the list buy made: back to the occasion's normal round.
update concierge.orders set status = 'failed', failure_type = 'out_of_stock', hold_reason = null where id = :'d_order';
select concierge.reconcile_round(:'d_round');
select tests.act_as_server();
select lives_ok(format('select concierge.drop_failed_order(%L, %L, %L, %L)', :'d_round', :'u', :'d_lock', :'d_order'),
  'Remove this gift on a round only the list buy made');
select tests.reset_role();
select is(
  (select array[r.status::text, coalesce(r.attention_reason, 'none'), r.next_action_at::text, (r.closed_at is null)::text]
     from concierge.gift_rounds r where r.id = :'d_round'),
  array['scheduled', 'none', (((tests.lb_dates() ->> 'occasion_date')::date - 37)::timestamp at time zone 'utc')::text, 'true'],
  'the round is scheduled again, due on its normal start date, with no attention reason');
select is((select array[i.status, o.resolved::text] from concierge.orders o join concierge.gift_ideas i on i.id = o.idea_id
            where o.id = :'d_order'),
  array['rejected', 'true'], 'the failure is resolved and the list idea rejected, so the idea run saves fresh ideas');
select is(lists.claim_holder(:'i_d', :'u'), 'none', 'and the claim goes back to the list');
select is((select late from concierge.gift_rounds where id = :'d_round'), false, 'before its normal start, it isn''t late');

-- Past the normal start date: due now, and late, as planRoundStart marks it.
select * from tests.lb_person(:'u', 20) \gset lt_
select tests.lb_item('Late start gift') as i_lt \gset
select tests.lb_call(:'u', :'lt_person_id', :'lt_occasion_id', :'i_lt', 20) as lt_res \gset
update concierge.orders set status = 'failed', failure_type = 'out_of_stock', hold_reason = null
 where id = (:'lt_res'::jsonb ->> 'order_id')::uuid;
select concierge.reconcile_round((:'lt_res'::jsonb ->> 'round_id')::uuid);
select concierge.drop_failed_order((:'lt_res'::jsonb ->> 'round_id')::uuid, :'u', (:'lt_res'::jsonb ->> 'lock')::timestamptz,
                                   (:'lt_res'::jsonb ->> 'order_id')::uuid);
select is((select array[status::text, late::text, (next_action_at = now())::text] from concierge.gift_rounds
            where id = (:'lt_res'::jsonb ->> 'round_id')::uuid),
  array['scheduled', 'true', 'true'], 'a round past its normal start goes back due now and late');

-- Next to another gift: only this one goes, and the round follows the other.
select * from tests.lb_person(:'u') \gset n2_
select tests.lb_round(:'u', :'n2_person_id', :'n2_occasion_id', 'ordered') as n2_round \gset
select tests.lb_round_order(:'n2_round', 'placed') as n2_first \gset
select tests.lb_item('Company gift') as i_n2 \gset
select tests.lb_call(:'u', :'n2_person_id', :'n2_occasion_id', :'i_n2') as n2_res \gset
update concierge.orders set status = 'failed', failure_type = 'out_of_stock', hold_reason = null
 where id = (:'n2_res'::jsonb ->> 'order_id')::uuid;
select concierge.reconcile_round(:'n2_round');
select tests.act_as_server();
select lives_ok(format('select concierge.drop_failed_order(%L, %L, %L, %L)', :'n2_round', :'u', :'n2_res'::jsonb ->> 'lock',
                       :'n2_res'::jsonb ->> 'order_id'),
  'Remove this gift next to a placed gift');
select tests.reset_role();
select is((select status::text from concierge.gift_rounds where id = :'n2_round'), 'ordered', 'the round follows the placed gift');
select is((select array[resolved::text, (select status from concierge.orders where id = :'n2_first')]
             from concierge.orders where id = (:'n2_res'::jsonb ->> 'order_id')::uuid),
  array['true', 'placed'], 'the failure is resolved and the other gift untouched');
select is(lists.claim_holder(:'i_n2', :'u'), 'none', 'its claim goes back to the list');
select ok(not exists (select 1 from concierge.untold_failures(:'n2_round'))
          and not exists (select 1 from concierge.round_sends where round_id = :'n2_round' and step like 'fail:%'),
  'no fail: key is written, and no later email tells the removed failure');

-- The round screen's gift fails next to a placed list gift: it can be removed too.
select * from tests.lb_person(:'u') \gset n3_
select tests.lb_round(:'u', :'n3_person_id', :'n3_occasion_id', 'ordered') as n3_round \gset
select tests.lb_round_order(:'n3_round', 'placed') as n3_first \gset
select tests.lb_item('Kept gift') as i_n3 \gset
select tests.lb_call(:'u', :'n3_person_id', :'n3_occasion_id', :'i_n3') as n3_res \gset
update concierge.orders set status = 'placed', hold_reason = null where id = (:'n3_res'::jsonb ->> 'order_id')::uuid;
update concierge.orders set status = 'failed', failure_type = 'too_late' where id = :'n3_first';
select concierge.reconcile_round(:'n3_round');
select tests.act_as_server();
select lives_ok(format('select concierge.drop_failed_order(%L, %L, %L, %L)', :'n3_round', :'u', :'n3_res'::jsonb ->> 'lock', :'n3_first'),
  'Remove this gift for a round-screen gift next to a placed list gift');
select tests.reset_role();
select is((select status::text from concierge.gift_rounds where id = :'n3_round'), 'ordered', 'the round follows the list gift');
select is(lists.claim_holder(:'i_n3', :'u'), 'mine', 'the list gift keeps its claim');

-- Next to a refunded gift: reconcile_round counts a refunded gift as bought, so the round
-- stays ordered and closes at its ship-by day; the daily news tells the refund (T89).
select * from tests.lb_person(:'u') \gset rf_
select tests.lb_round(:'u', :'rf_person_id', :'rf_occasion_id', 'ordered') as rf_round \gset
select tests.lb_round_order(:'rf_round', 'placed') as rf_first \gset
select tests.lb_item('Beside a refund') as i_rf \gset
select tests.lb_call(:'u', :'rf_person_id', :'rf_occasion_id', :'i_rf') as rf_res \gset
update concierge.orders set status = 'failed', failure_type = 'out_of_stock', hold_reason = null
 where id = (:'rf_res'::jsonb ->> 'order_id')::uuid;
update concierge.orders set status = 'refunded' where id = :'rf_first';
select concierge.reconcile_round(:'rf_round');
select lives_ok(format('select concierge.drop_failed_order(%L, %L, %L, %L)', :'rf_round', :'u', :'rf_res'::jsonb ->> 'lock',
                       :'rf_res'::jsonb ->> 'order_id'),
  'Remove this gift next to a refunded gift');
select is((select status::text from concierge.gift_rounds where id = :'rf_round'), 'ordered',
  'the round reads ordered, as reconcile_round counts a refunded gift');

-- ─── replace_failed_order: a failed list gift is fixed only as the same gift ──────
select * from tests.lb_person(:'u') \gset o_
select tests.lb_item('Price-up gift') as i_o \gset
select tests.lb_call(:'u', :'o_person_id', :'o_occasion_id', :'i_o') as o_res \gset
select (:'o_res'::jsonb ->> 'round_id') as o_round, (:'o_res'::jsonb ->> 'lock') as o_lock,
       (:'o_res'::jsonb ->> 'order_id') as o_order \gset
update concierge.orders set status = 'failed', failure_type = 'price_up', hold_reason = null where id = :'o_order';
select concierge.reconcile_round(:'o_round');
insert into concierge.gift_ideas (user_id, round_id, title, price_cents, est_total_cents, goods_cents, rank, source, status)
values (:'u', :'o_round', 'Next best', 1500, 1700, 1600, 2, 'generated', 'proposed') returning id as o_other \gset
select tests.act_as_server();
select throws_ok(format('select * from concierge.replace_failed_order(%L, %L, %L, %L, %L)', :'o_round', :'u', :'o_lock', :'o_order',
                        tests.lb_order() || jsonb_build_object('idea_id', :'o_other')),
  'P0001', 'replace_failed_order: replaced', 'a failed list gift isn''t replaced by another idea');
select replace_failed_order.list_buy as o_new_mark
  from concierge.replace_failed_order(:'o_round', :'u', :'o_lock', :'o_order',
         tests.lb_order(1320) || jsonb_build_object('idea_id', (select idea_id from concierge.orders where id = :'o_order'),
                                                    'new_total_cents', 1300, 'new_goods_cents', 1200)) replace_failed_order \gset
select tests.reset_role();
select is(:'o_new_mark'::boolean, true, 'its re-buy at today''s price is list_buy too');

-- An address Zinc rejects: the held order made again keeps the mark.
update concierge.orders set status = 'placing', hold_reason = null where round_id = :'o_round' and status = 'held';
select concierge.fail_order_row(o, 'invalid_shipping_address') from concierge.orders o where o.round_id = :'o_round' and o.status = 'placing';
select is((select array[status, hold_reason, list_buy::text] from concierge.orders
            where round_id = :'o_round' and status = 'held'),
  array['held', 'address', 'true'], 'the order waiting for a new address is still list_buy');

select * from finish();
rollback;
