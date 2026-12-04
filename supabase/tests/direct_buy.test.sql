-- Buying an AI idea or a saved gift straight (T111): a direct buy is the list buy with a
-- source. Its checks share the list buy's daily limits, buy_direct_gift shares buy_list_gift's
-- round step (list_buy_round), orders a `direct` idea marked list_buy with no claim, and is
-- refused for a product already on one of the buyer's live orders for the person, whichever
-- way it was bought. buy_list_gift gains the same product check.
begin;
\ir _helpers.psql
select plan(109);

-- The figures below were written for fee parts of 65 + 35 cents (margin_cents 100); pinned so
-- a later change to the settings doesn't move them.
update concierge.app_settings set value = '65' where key = 'fee_part_ai_cents';
update concierge.app_settings set value = '35' where key = 'fee_part_running_cents';

-- ─── the switch, seeded off ────────────────────────────────────────────────────
select is((select value #>> '{}' from concierge.app_settings where key = 'direct_buy_enabled'), '0',
  'direct_buy_enabled is seeded off');

update concierge.app_settings set value = '1'
 where key in ('zinc_ordering_enabled', 'connect_enabled', 'list_buy_enabled', 'direct_buy_enabled');

select tests.create_user('db-buyer@example.com', 'Aaron') as u \gset
insert into concierge.accounts (user_id, paid_features, buyer_phone, funding_mode, stripe_customer_id, stripe_payment_method_id)
values (:'u', true, '5555550100', 'connect', 'cus_1', 'pm_1');
select tests.create_user('db-wallet@example.com', 'Wally') as w \gset
insert into concierge.accounts (user_id, funding_mode, paid_features, buyer_phone, zinc_connected_at, zinc_api_key_secret_id, zinc_env)
values (:'w', 'zinc_wallet', true, '5555550101', now(), gen_random_uuid(), 'test');
select tests.create_user('db-other@example.com', 'Olive') as other \gset
insert into concierge.accounts (user_id, paid_features, buyer_phone, funding_mode, stripe_customer_id, stripe_payment_method_id)
values (:'other', true, '5555550102', 'connect', 'cus_2', 'pm_2');
select tests.create_user('db-jen@example.com', 'Jennifer') as jen \gset
insert into lists.lists (owner_id, title) values (:'jen', 'Jen''s direct list') returning id as list_id \gset

create function tests.db_today() returns date language sql as $$ select (now() at time zone 'utc')::date; $$;

-- A person of p_user with a birthday p_days from today, on no list.
create function tests.db_person(p_user uuid, p_days int default 40)
returns table (person_id uuid, occasion_id uuid) language plpgsql as $$
declare v_person uuid; v_occasion uuid; v_date date := tests.db_today() + p_days;
begin
  insert into public.people (user_id, name, relationship) values (p_user, 'Kate', 'friend') returning id into v_person;
  insert into concierge.occasions (user_id, person_id, kind, month, day)
  values (p_user, v_person, 'birthday', extract(month from v_date)::int, extract(day from v_date)::int)
  returning id into v_occasion;
  return query select v_person, v_occasion;
end $$;

-- Another occasion of the person, p_days from today.
create function tests.db_occasion(p_user uuid, p_person uuid, p_days int, p_kind text default 'anniversary')
returns uuid language sql as $$
  insert into concierge.occasions (user_id, person_id, kind, month, day)
  values (p_user, p_person, p_kind, extract(month from tests.db_today() + p_days)::int,
          extract(day from tests.db_today() + p_days)::int)
  returning id;
$$;

-- The round dates planRoundStart gives an occasion p_days out (7 planning days, a
-- 2-day buffer, 28 lead days).
create function tests.db_dates(p_days int default 40) returns jsonb language sql as $$
  select jsonb_build_object('occasion_year', extract(year from d)::int, 'occasion_date', d,
                            'ship_by_deadline', d - 9, 'start_date', greatest(tests.db_today(), d - 37),
                            'late', tests.db_today() > d - 37)
    from (select tests.db_today() + p_days as d) x;
$$;

-- An AI idea on Gift ideas (on demand: no round).
create function tests.db_ai(p_user uuid, p_person uuid, p_product text default 'B0AI') returns uuid language sql as $$
  insert into concierge.gift_ideas (user_id, person_id, title, retailer, product_url, retailer_product_id, price_cents,
                                    est_total_cents, rank, source, status, reason)
  values (p_user, p_person, 'Pour-over kettle', 'amazon', 'https://www.amazon.com/dp/' || p_product, p_product, 1000, 1180, 1,
          'generated', 'proposed', 'She makes coffee every morning')
  returning id;
$$;

-- A saved gift, saved as the buyer.
create function tests.db_saved(p_user uuid, p_person uuid, p_product text default 'B0SV') returns uuid language plpgsql as $$
declare v_id uuid;
begin
  perform tests.act_as(p_user);
  insert into concierge.saved_gifts (user_id, person_id, name, price_cents, product_url, retailer_product_id)
  values (p_user, p_person, 'Wool scarf', 1000, 'https://www.amazon.com/dp/' || p_product, p_product)
  returning id into v_id;
  perform tests.reset_role();
  return v_id;
end $$;

-- Today's quote for the gift.
create function tests.db_idea(p_product text default 'B0AI') returns jsonb language sql as $$
  select jsonb_build_object('title', 'Pour-over kettle', 'retailer', 'Amazon', 'product_url', 'https://www.amazon.com/dp/' || p_product,
                            'retailer_product_id', p_product, 'offer_id', 'offer-1', 'seller_name', 'Amazon', 'first_party', true,
                            'price_cents', 1000, 'est_shipping_cents', 0, 'est_tax_cents', 80, 'est_total_cents', 1180,
                            'goods_cents', 1080, 'handling_days_max', 1, 'delivery_days_min', 2, 'delivery_days_max', 3,
                            'arrive_by', tests.db_today() + 5, 'image_url', 'https://m.media-amazon.com/k.jpg',
                            'over_budget', false, 'reason', 'never saved');
$$;

-- An order element with today's launch fees.
create function tests.db_order(p_max int default 1188) returns jsonb language sql as $$
  select jsonb_build_object('max_price_cents', p_max, 'ship_to', 'recipient', 'address_source', 'own',
                            'gift_message', 'Happy birthday',
                            'address', jsonb_build_object('recipient_first_name', 'Kate', 'recipient_last_name', 'Allen',
                                                          'address_line1', '12 Oak St', 'city', 'Dayton', 'state', 'OH',
                                                          'zip', '45402', 'country', 'US'),
                            'margin_cents', 100, 'zinc_fee_cents', 100, 'card_fee_bps', 290, 'card_fee_fixed_cents', 30);
$$;

create function tests.db_charge(p_max int default 1188) returns int language sql as $$
  select concierge.card_charge_cents(p_max, 100, 100, 290, 30);
$$;

-- A direct check as Buy then Buy now leave it: taken, shown and used.
create function tests.db_check(p_user uuid, p_source text, p_source_id uuid, p_product text, p_shown int default null)
returns uuid language plpgsql as $$
declare v_id uuid := (concierge.take_direct_buy_check(p_user, p_source, p_source_id) ->> 'check_id')::uuid;
begin
  perform concierge.show_list_buy_check(p_user, v_id, coalesce(p_shown, tests.db_charge()), 'Amazon', p_product,
                                        'https://www.amazon.com/dp/' || p_product);
  perform concierge.use_direct_buy_check(p_user, p_source, p_source_id, v_id);
  return v_id;
end $$;

-- buy_direct_gift with the fixtures. p_quote is the product today's quote is for.
create function tests.db_call(p_user uuid, p_person uuid, p_occasion uuid, p_source text, p_source_id uuid,
                              p_product text default 'B0AI', p_days int default 40, p_shown int default null,
                              p_round jsonb default null, p_quote text default null)
returns jsonb language sql as $$
  select concierge.buy_direct_gift(p_user, p_person, p_occasion, p_source, p_source_id,
                                   tests.db_check(p_user, p_source, p_source_id, p_product, p_shown),
                                   tests.db_idea(coalesce(p_quote, p_product)), tests.db_order(),
                                   coalesce(p_round, tests.db_dates(p_days)), now());
$$;

create function tests.db_sql(p_user uuid, p_person uuid, p_occasion uuid, p_source text, p_source_id uuid,
                             p_product text default 'B0AI', p_days int default 40, p_shown int default null,
                             p_round jsonb default null, p_quote text default null)
returns text language sql as $$
  select format('select tests.db_call(%L, %L, %L, %L, %L, %L, %L, %L, %L, %L)', p_user, p_person, p_occasion, p_source,
                p_source_id, p_product, p_days, p_shown, p_round, p_quote);
$$;

-- An existing round for the occasion, as the tick makes it (dates of tests.db_dates).
create function tests.db_round(p_user uuid, p_person uuid, p_occasion uuid, p_status text, p_days int default 40)
returns uuid language sql as $$
  insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline,
                                     budget_cents, status, next_action_at, approved_at)
  select p_user, p_person, p_occasion, (d ->> 'occasion_year')::int, (d ->> 'occasion_date')::date,
         (d ->> 'ship_by_deadline')::date, 3000, p_status::concierge.round_status, now(),
         case when p_status = 'ordered' then '2026-01-01T00:00:00Z'::timestamptz end
    from (select tests.db_dates(p_days) as d) x
  returning id;
$$;

-- A round gift chosen from the round screen: an AI idea (its store saved lower case) and its order.
create function tests.db_round_order(p_round uuid, p_status text, p_mode text default 'connect', p_product text default null)
returns uuid language plpgsql as $$
declare v_user uuid := (select user_id from concierge.gift_rounds where id = p_round); v_idea uuid; v_order uuid;
begin
  insert into concierge.gift_ideas (user_id, round_id, title, retailer, retailer_product_id, price_cents, est_total_cents,
                                    goods_cents, rank, source, status)
  values (v_user, p_round, 'Cake tester', case when p_product is not null then 'amazon' end, p_product, 1800, 2044, 1944, 1,
          'generated', 'selected') returning id into v_idea;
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

-- Placed, with its lease given back, as after the app places a bought gift.
create function tests.db_placed(p_res jsonb) returns void language plpgsql as $$
begin
  update concierge.orders set status = 'placed', hold_reason = null where id = (p_res ->> 'order_id')::uuid;
  perform concierge.reconcile_round((p_res ->> 'round_id')::uuid);
  perform concierge.release_round((p_res ->> 'round_id')::uuid, (p_res ->> 'lock')::timestamptz);
end $$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

-- ─── who can touch it ──────────────────────────────────────────────────────────
select table_privs_are('concierge', 'list_buy_checks', 'authenticated', array[]::text[], 'signed-in people still can''t touch the checks');
select ok(not exists (
    select 1 from unnest(array['concierge.take_direct_buy_check(uuid, text, uuid)',
                               'concierge.use_direct_buy_check(uuid, text, uuid, uuid)',
                               'concierge.buy_direct_gift(uuid, uuid, uuid, text, uuid, uuid, jsonb, jsonb, jsonb, timestamptz)',
                               'concierge.list_buy_round(uuid, uuid, uuid, jsonb, timestamptz)']) f,
                  unnest(array['public', 'anon', 'authenticated']) r
     where has_function_privilege(r, f, 'execute')),
  'nobody signed in, no visitor and not public can call any of the new functions');
select ok(has_function_privilege('service_role', 'concierge.take_direct_buy_check(uuid, text, uuid)', 'execute')
          and has_function_privilege('service_role', 'concierge.use_direct_buy_check(uuid, text, uuid, uuid)', 'execute')
          and has_function_privilege('service_role', 'concierge.buy_direct_gift(uuid, uuid, uuid, text, uuid, uuid, jsonb, jsonb, jsonb, timestamptz)', 'execute')
          and has_function_privilege('service_role', 'concierge.reissue_list_buy_check(uuid, uuid)', 'execute'),
  'the server can call the direct check and buy functions');
select ok(not has_function_privilege('service_role', 'concierge.list_buy_round(uuid, uuid, uuid, jsonb, timestamptz)', 'execute'),
  'nobody can call the round step directly, only the two buy functions');

-- ─── the check's source ────────────────────────────────────────────────────────
insert into lists.list_items (list_id, position, name, price_cents, product_url)
values (:'list_id', 0, 'Kettle', 1000, 'https://www.amazon.com/dp/B0LI') returning id as i_k \gset
select throws_ok(format('insert into concierge.list_buy_checks (user_id, list_item_id, source_id) values (%L, %L, %L)',
                        :'u', :'i_k', gen_random_uuid()),
  '23514', null, 'a list check can''t carry a source id');
select throws_ok(format('insert into concierge.list_buy_checks (user_id, source) values (%L, ''idea'')', :'u'),
  '23514', null, 'a direct check needs its source id');
select throws_ok(format('insert into concierge.list_buy_checks (user_id, list_item_id, source, source_id) values (%L, %L, ''saved'', %L)',
                        :'u', :'i_k', gen_random_uuid()),
  '23514', null, 'a direct check has no list gift');
select throws_ok(format('insert into concierge.list_buy_checks (user_id, source, source_id) values (%L, ''round'', %L)',
                        :'u', gen_random_uuid()),
  '23514', null, 'a source is list, idea or saved');
select (concierge.take_list_buy_check(:'u', :'i_k') ->> 'check_id') as lk \gset
select is((select array[source, coalesce(source_id::text, '-')] from concierge.list_buy_checks where id = :'lk'),
  array['list', '-'], 'a list check is a list check, as before');
select throws_ok(format('select concierge.take_direct_buy_check(%L, ''list'', %L)', :'u', gen_random_uuid()),
  'P0001', 'take_direct_buy_check: check', 'a direct check is for an idea or a saved gift');

-- ─── one daily limit for both kinds ─────────────────────────────────────────────
select * from tests.db_person(:'u') \gset p_
select tests.db_ai(:'u', :'p_person_id') as ai \gset
select tests.create_user('db-busy@example.com') as busy \gset
insert into concierge.list_buy_checks (user_id, list_item_id, created_at)
select :'busy', :'i_k', now() - interval '1 hour' from generate_series(1, 19);
select tests.act_as_server();
select concierge.take_direct_buy_check(:'busy', 'idea', :'ai') as busy_k \gset
select tests.reset_role();
select is((:'busy_k'::jsonb) ->> 'ok', 'true', 'the 20th lookup of the day may be a direct one');
select is((select array[source, source_id::text, coalesce(list_item_id::text, '-'), lookups::text] from concierge.list_buy_checks
            where id = ((:'busy_k'::jsonb) ->> 'check_id')::uuid),
  array['idea', :'ai', '-', '1'], 'it records the source and its id, no list gift, one lookup');
select is(concierge.take_direct_buy_check(:'busy', 'saved', gen_random_uuid()), '{"ok": false, "reason": "user_limit"}'::jsonb,
  'then the 21st, direct, is refused');
select is(concierge.take_list_buy_check(:'busy', :'i_k'), '{"ok": false, "reason": "user_limit"}'::jsonb,
  'and so is a list one: both kinds count toward one limit');
select concierge.show_list_buy_check(:'busy', ((:'busy_k'::jsonb) ->> 'check_id')::uuid, 1461, 'Amazon', 'B0AI');
select throws_ok(format('select concierge.use_direct_buy_check(%L, ''idea'', %L, %L)', :'busy', :'ai', (:'busy_k'::jsonb) ->> 'check_id'),
  'P0001', 'use_direct_buy_check: user_limit', 'Buy now''s lookup is refused at the limit too');
delete from concierge.list_buy_checks where user_id = :'busy';

-- use_direct_buy_check: once, for its own user, source and gift, for 30 minutes.
select (concierge.take_direct_buy_check(:'u', 'idea', :'ai') ->> 'check_id') as k1 \gset
select concierge.show_list_buy_check(:'u', :'k1', 1461, 'Amazon', 'B0AI');
select throws_ok(format('select concierge.use_direct_buy_check(%L, ''idea'', %L, %L)', :'other', :'ai', :'k1'),
  'P0001', 'use_direct_buy_check: check', 'another user''s check is refused');
select throws_ok(format('select concierge.use_direct_buy_check(%L, ''saved'', %L, %L)', :'u', :'ai', :'k1'),
  'P0001', 'use_direct_buy_check: check', 'a check for another source is refused');
select throws_ok(format('select concierge.use_direct_buy_check(%L, ''idea'', %L, %L)', :'u', gen_random_uuid(), :'k1'),
  'P0001', 'use_direct_buy_check: check', 'a check for another gift is refused');
select throws_ok(format('select concierge.use_list_buy_check(%L, %L, %L)', :'u', :'i_k', :'k1'),
  'P0001', 'use_list_buy_check: check', 'a direct check can''t be used as a list one');
select is(concierge.use_direct_buy_check(:'u', 'idea', :'ai', :'k1'), 1461, 'using it gives back the M it showed');
select is((select array[(used_at is not null)::text, lookups::text] from concierge.list_buy_checks where id = :'k1'),
  array['true', '2'], 'and marks it used, counting Buy now''s lookup');
select throws_ok(format('select concierge.use_direct_buy_check(%L, ''idea'', %L, %L)', :'u', :'ai', :'k1'),
  'P0001', 'use_direct_buy_check: check', 'a used check is refused');
select (concierge.take_direct_buy_check(:'u', 'idea', :'ai') ->> 'check_id') as k2 \gset
select concierge.show_list_buy_check(:'u', :'k2', 1461, 'Amazon', 'B0AI');
update concierge.list_buy_checks set created_at = now() - interval '31 minutes' where id = :'k2';
select throws_ok(format('select concierge.use_direct_buy_check(%L, ''idea'', %L, %L)', :'u', :'ai', :'k2'),
  'P0001', 'use_direct_buy_check: check', 'a stale check is refused');

-- A price change: the reissued check keeps its source.
select concierge.reissue_list_buy_check(:'u', :'k1') as k1_new \gset
select is((select array[source, source_id::text, coalesce(list_item_id::text, '-'), lookups::text] from concierge.list_buy_checks
            where id = :'k1_new'),
  array['idea', :'ai', '-', '0'], 'a reissued direct check keeps its source and gift, uncounted');

-- A direct check is never a list check, even with no list gift given.
select (concierge.take_direct_buy_check(:'u', 'idea', :'ai') ->> 'check_id') as k5 \gset
select concierge.show_list_buy_check(:'u', :'k5', 1461, 'Amazon', 'B0AI');
select throws_ok(format('select concierge.use_list_buy_check(%L, null, %L)', :'u', :'k5'),
  'P0001', 'use_list_buy_check: check', 'a direct check can''t be used as a list one with no list gift');

-- Switched off (direct_buy_enabled, or list_buy_enabled covering it): nothing taken or counted.
update concierge.app_settings set value = '0' where key = 'direct_buy_enabled';
select is(concierge.take_direct_buy_check(:'u', 'idea', :'ai'), '{"ok": false, "reason": "off"}'::jsonb,
  'Buy takes no check with direct_buy_enabled 0');
select throws_ok(format('select concierge.use_direct_buy_check(%L, ''idea'', %L, %L)', :'u', :'ai', :'k5'),
  'P0001', 'use_direct_buy_check: off', 'Buy now uses no check with direct_buy_enabled 0');
update concierge.app_settings set value = '1' where key = 'direct_buy_enabled';
update concierge.app_settings set value = '0' where key = 'list_buy_enabled';
select is(concierge.take_direct_buy_check(:'u', 'idea', :'ai'), '{"ok": false, "reason": "off"}'::jsonb,
  'nor with list_buy_enabled 0');
select throws_ok(format('select concierge.use_direct_buy_check(%L, ''idea'', %L, %L)', :'u', :'ai', :'k5'),
  'P0001', 'use_direct_buy_check: off', 'nor Buy now');
update concierge.app_settings set value = '1' where key = 'list_buy_enabled';
select is((select array[lookups::text, coalesce(used_at::text, '-')] from concierge.list_buy_checks where id = :'k5'),
  array['1', '-'], 'the check refused while off is neither used nor counted again');
select is((select count(*)::int from concierge.list_buy_checks where user_id = :'u' and source = 'idea' and source_id = :'ai'), 4,
  'and no check was taken while off');

-- The buys below take many checks; the limits aren't what they test.
update concierge.app_settings set value = '100000' where key in ('list_buy_checks_per_day', 'list_buy_checks_per_day_total');

-- ─── an AI idea, bought on a new round ─────────────────────────────────────────────
select tests.act_as_server();
select concierge.buy_direct_gift(:'u', :'p_person_id', :'p_occasion_id', 'idea', :'ai', tests.db_check(:'u', 'idea', :'ai', 'B0AI'),
                                 tests.db_idea(), tests.db_order(), tests.db_dates(), now()) as p_res \gset
select tests.reset_role();
select (:'p_res'::jsonb ->> 'round_id') as p_round, (:'p_res'::jsonb ->> 'lock') as p_lock,
       (:'p_res'::jsonb ->> 'order_id') as p_order \gset
select is(
  (select array[r.person_id::text, r.occasion_id::text, r.status::text, (r.locked_until = :'p_lock'::timestamptz)::text]
     from concierge.gift_rounds r where r.id = :'p_round'),
  array[:'p_person_id', :'p_occasion_id', 'needs_attention', 'true'], 'a round is created for the occasion, leased to this request');
select is(
  (select array[i.source, coalesce(i.list_item_id::text, '-'), coalesce(i.reason, '-'), i.status, i.person_id::text,
                i.retailer, i.retailer_product_id, (i.id <> :'ai'::uuid)::text]
     from concierge.gift_ideas i join concierge.orders o on o.idea_id = i.id where o.id = :'p_order'),
  array['direct', '-', '-', 'selected', :'p_person_id', 'Amazon', 'B0AI', 'true'],
  'the gift is a new direct idea on the round, with no list gift and no reason');
select is(
  (select array[o.list_buy::text, o.status, o.funding_mode, o.max_charge_cents::text, o.max_price_cents::text]
     from concierge.orders o where o.id = :'p_order'),
  array['true', 'held', 'connect', tests.db_charge()::text, '1188'], 'one list_buy card order, held for placing');
select is((select count(*)::int from lists.gift_claims where claimer_id = :'u'), 0, 'and no claim on any list');
select is((select status from concierge.gift_ideas where id = :'ai'), 'proposed', 'the AI idea on Gift ideas stays as it was');
select ok((select bought_at is not null from concierge.list_buy_checks where source = 'idea' and source_id = :'ai' and bought_at is not null
            limit 1), 'the check is marked bought');

-- A check buys once.
select (select id from concierge.list_buy_checks where source = 'idea' and source_id = :'ai' and bought_at is not null) as p_check \gset
select throws_ok(format('select concierge.buy_direct_gift(%L, %L, %L, ''idea'', %L, %L, %L, %L, %L, now())', :'u', :'p_person_id',
                        :'p_occasion_id', :'ai', :'p_check', tests.db_idea(), tests.db_order(), tests.db_dates()),
  'P0001', 'buy_direct_gift: check', 'a check that already bought is refused');

-- Two tabs: the second Buy now on the same occasion finds the lease held.
select throws_ok(tests.db_sql(:'u', :'p_person_id', :'p_occasion_id', 'idea', :'ai'),
  'P0001', 'buy_direct_gift: busy', 'a second Buy now on the same occasion is busy');
-- For another occasion: the product is already on a live order for this person.
select tests.db_occasion(:'u', :'p_person_id', 60) as p_occ2 \gset
select throws_ok(tests.db_sql(:'u', :'p_person_id', :'p_occ2', 'idea', :'ai', 'B0AI', 60),
  'P0001', 'buy_direct_gift: already_bought', 'the same AI idea for another occasion is already bought');
-- The same product saved as a gift: already bought, from the other source.
select tests.db_saved(:'u', :'p_person_id', 'B0AI') as p_saved \gset
select throws_ok(tests.db_sql(:'u', :'p_person_id', :'p_occ2', 'saved', :'p_saved', 'B0AI', 60),
  'P0001', 'buy_direct_gift: already_bought', 'the same product as a saved gift is already bought');
select is((select count(*)::int from concierge.gift_rounds where person_id = :'p_person_id'), 1,
  'and the refused buys left no round for the other occasion');

-- ─── the failed direct gift's ways out ──────────────────────────────────────────────
-- Alone on the round the direct buy made: Remove hands the occasion back and rejects the idea.
update concierge.orders set status = 'failed', failure_type = 'out_of_stock', hold_reason = null where id = :'p_order';
select concierge.reconcile_round(:'p_round');
select tests.act_as_server();
select lives_ok(format('select concierge.drop_failed_order(%L, %L, %L, %L)', :'p_round', :'u', :'p_lock', :'p_order'),
  'Remove this gift on a round only the direct buy made');
select tests.reset_role();
select is(
  (select array[r.status::text, coalesce(r.attention_reason, 'none'), i.status, o.resolved::text]
     from concierge.gift_rounds r join concierge.orders o on o.round_id = r.id join concierge.gift_ideas i on i.id = o.idea_id
    where o.id = :'p_order'),
  array['scheduled', 'none', 'rejected', 'true'], 'the round is scheduled again and the direct idea rejected');
-- Failed and resolved, the product can be bought again.
select lives_ok(tests.db_sql(:'u', :'p_person_id', :'p_occ2', 'saved', :'p_saved', 'B0AI', 60),
  'once the first failed and was removed, the same product can be bought again');
select is((select count(*)::int from concierge.list_buy_checks where source = 'saved' and source_id = :'p_saved' and bought_at is not null), 1,
  'as a saved gift');
select ok(exists (select 1 from concierge.saved_gifts where id = :'p_saved'), 'a saved gift stays saved');

-- A price rise: re-bought only as the same gift, keeping the mark.
select * from tests.db_person(:'u') \gset o_
select tests.db_saved(:'u', :'o_person_id', 'B0PU') as o_saved \gset
select tests.db_call(:'u', :'o_person_id', :'o_occasion_id', 'saved', :'o_saved', 'B0PU') as o_res \gset
select (:'o_res'::jsonb ->> 'round_id') as o_round, (:'o_res'::jsonb ->> 'lock') as o_lock,
       (:'o_res'::jsonb ->> 'order_id') as o_order \gset
update concierge.orders set status = 'failed', failure_type = 'price_up', hold_reason = null where id = :'o_order';
select concierge.reconcile_round(:'o_round');
insert into concierge.gift_ideas (user_id, round_id, title, price_cents, est_total_cents, goods_cents, rank, source, status)
values (:'u', :'o_round', 'Next best', 1500, 1700, 1600, 2, 'generated', 'proposed') returning id as o_other \gset
select tests.act_as_server();
select throws_ok(format('select * from concierge.replace_failed_order(%L, %L, %L, %L, %L)', :'o_round', :'u', :'o_lock', :'o_order',
                        tests.db_order() || jsonb_build_object('idea_id', :'o_other')),
  'P0001', 'replace_failed_order: replaced', 'a failed direct gift isn''t replaced by another idea');
select replace_failed_order.list_buy as o_new_mark
  from concierge.replace_failed_order(:'o_round', :'u', :'o_lock', :'o_order',
         tests.db_order(1320) || jsonb_build_object('idea_id', (select idea_id from concierge.orders where id = :'o_order'),
                                                    'new_total_cents', 1300, 'new_goods_cents', 1200)) replace_failed_order \gset
select tests.reset_role();
select is(:'o_new_mark'::boolean, true, 'its re-buy at today''s price is list_buy too');

-- ─── a second gift on an ordered round ──────────────────────────────────────────────
select * from tests.db_person(:'u') \gset h_
select tests.db_round(:'u', :'h_person_id', :'h_occasion_id', 'ordered') as h_round \gset
select tests.db_round_order(:'h_round', 'placed') as h_first \gset
select tests.db_ai(:'u', :'h_person_id', 'B0H2') as h_ai \gset
select tests.db_call(:'u', :'h_person_id', :'h_occasion_id', 'idea', :'h_ai', 'B0H2') as h_res \gset
select is((:'h_res'::jsonb ->> 'round_id'), :'h_round', 'the round the tick made is used');
select is((select array_agg(list_buy::text || '/' || status order by list_buy) from concierge.orders where round_id = :'h_round'),
  array['false/placed', 'true/held'], 'the first gift is untouched and the direct gift sits beside it');

-- ─── a product already given, however it was bought ────────────────────────────────
-- A round order saved its store lower case.
select * from tests.db_person(:'u') \gset rd_
select tests.db_round(:'u', :'rd_person_id', :'rd_occasion_id', 'ordered') as rd_round \gset
select tests.db_round_order(:'rd_round', 'placed', 'connect', 'B0RD');
select tests.db_saved(:'u', :'rd_person_id', 'B0RD') as rd_saved \gset
select tests.db_occasion(:'u', :'rd_person_id', 60) as rd_occ2 \gset
select throws_ok(tests.db_sql(:'u', :'rd_person_id', :'rd_occ2', 'saved', :'rd_saved', 'B0RD', 60),
  'P0001', 'buy_direct_gift: already_bought', 'a product on a live round order (store saved as amazon) is already bought');
-- For another person it's another gift.
select * from tests.db_person(:'u') \gset rd2_
select tests.db_saved(:'u', :'rd2_person_id', 'B0RD') as rd2_saved \gset
select lives_ok(tests.db_sql(:'u', :'rd2_person_id', :'rd2_occasion_id', 'saved', :'rd2_saved', 'B0RD'),
  'the same product for another person is bought');
-- The round approval: "Buy this" on another occasion's round for a product bought directly.
select tests.db_occasion(:'u', :'rd2_person_id', 60) as rd2_occ2 \gset
select tests.db_round(:'u', :'rd2_person_id', :'rd2_occ2', 'awaiting_approval', 60) as rd2_round \gset
update concierge.gift_rounds set locked_until = now() + interval '10 minutes' where id = :'rd2_round';
insert into concierge.gift_ideas (user_id, round_id, person_id, title, retailer, retailer_product_id, price_cents, est_total_cents,
                                  goods_cents, rank, source, status)
values (:'u', :'rd2_round', :'rd2_person_id', 'Wool scarf', 'amazon', 'B0RD', 1000, 1180, 1080, 1, 'generated', 'proposed')
returning id as rd2_idea \gset
select throws_ok(format('select * from concierge.approve_round(%L, %L, %L, %L)', :'rd2_round', :'u',
                        (select locked_until from concierge.gift_rounds where id = :'rd2_round'),
                        jsonb_build_array(tests.db_order() || jsonb_build_object('idea_id', :'rd2_idea'))),
  'P0001', 'approve_round: already_bought', 'the round approval refuses a product already bought directly for the person');

-- A list buy of a product already bought directly for the person.
insert into public.people (user_id, name, relationship) values (:'u', 'Jen', 'friend') returning id as l_person \gset
insert into lists.person_links (person_id, buyer_id, list_id, share_token)
select :'l_person', :'u', l.id, l.share_token from lists.lists l where l.id = :'list_id';
select tests.db_occasion(:'u', :'l_person', 40, 'birthday') as l_occ \gset
select tests.db_occasion(:'u', :'l_person', 60) as l_occ2 \gset
-- A gift on the person's linked list is bought as the list gift, so it's claimed.
select tests.db_saved(:'u', :'l_person', 'B0LI') as l_saved \gset
select throws_ok(tests.db_sql(:'u', :'l_person', :'l_occ', 'saved', :'l_saved', 'B0LI'),
  'P0001', 'buy_direct_gift: on_list', 'a product on the person''s linked list isn''t bought directly');
-- The list's owner adds it after the direct buy: the list buy is refused.
select tests.db_saved(:'u', :'l_person', 'B0LJ') as l_saved2 \gset
select tests.db_call(:'u', :'l_person', :'l_occ', 'saved', :'l_saved2', 'B0LJ') as l_res \gset
insert into lists.list_items (list_id, position, name, price_cents, product_url)
values (:'list_id', 2, 'Scarf', 1000, 'https://www.amazon.com/dp/B0LJ') returning id as i_lj \gset
select (concierge.take_list_buy_check(:'u', :'i_lj') ->> 'check_id') as l_check \gset
select concierge.show_list_buy_check(:'u', :'l_check', tests.db_charge(), 'amazon', 'B0LJ', 'https://www.amazon.com/dp/B0LJ');
select concierge.use_list_buy_check(:'u', :'i_lj', :'l_check');
select throws_ok(format('select concierge.buy_list_gift(%L, %L, %L, %L, %L, %L, %L, %L, now())', :'u', :'l_person', :'l_occ2', :'i_lj',
                        :'l_check', tests.db_dates(60),
                        tests.db_idea('B0LJ') || '{"retailer": "amazon", "reason": null}', tests.db_order()),
  'P0001', 'buy_list_gift: already_bought', 'a list gift whose product is on a live direct order is already bought');
select is(lists.claim_holder(:'i_lj', :'u'), 'none', 'and isn''t claimed');

-- ─── "already bought" is limited (owner, 2026-12-04): a live order, or the same occasion and year ─
-- A round for the occasion p_years_back years ago (0: this year's), with a gift of p_product
-- in p_order_status.
create function tests.db_given(p_user uuid, p_person uuid, p_occasion uuid, p_years_back int, p_product text,
                               p_order_status text, p_round_status text default 'ordered', p_days int default 40)
returns uuid language plpgsql as $$
declare v_date date := tests.db_today() + p_days - make_interval(years => p_years_back); v_round uuid;
begin
  insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline,
                                     budget_cents, status, next_action_at, approved_at)
  values (p_user, p_person, p_occasion, extract(year from v_date)::int, v_date, v_date - 9, 3000,
          p_round_status::concierge.round_status, now(), now())
  returning id into v_round;
  perform tests.db_round_order(v_round, p_order_status, 'connect', p_product);
  return v_round;
end $$;
grant execute on function tests.db_given(uuid, uuid, uuid, int, text, text, text, int) to service_role;

select * from tests.db_person(:'u') \gset ev_
select tests.db_occasion(:'u', :'ev_person_id', 60) as ev_occ2 \gset
-- Delivered for this occasion last year: bought again this year.
select tests.db_given(:'u', :'ev_person_id', :'ev_occasion_id', 1, 'B0EV1', 'delivered', 'complete');
select tests.db_saved(:'u', :'ev_person_id', 'B0EV1') as ev_s1 \gset
select lives_ok(tests.db_sql(:'u', :'ev_person_id', :'ev_occasion_id', 'saved', :'ev_s1', 'B0EV1'),
  'a product delivered for the same occasion last year can be bought again');
-- Delivered for another occasion this year: bought for this one.
select * from tests.db_person(:'u') \gset eo_
select tests.db_occasion(:'u', :'eo_person_id', 60) as eo_occ2 \gset
select tests.db_given(:'u', :'eo_person_id', :'eo_occ2', 0, 'B0EV2', 'delivered', 'complete', 60);
select tests.db_saved(:'u', :'eo_person_id', 'B0EV2') as eo_s \gset
select lives_ok(tests.db_sql(:'u', :'eo_person_id', :'eo_occasion_id', 'saved', :'eo_s', 'B0EV2'),
  'a product delivered for another occasion can be bought for this one');
-- Still live (shipped, not delivered) for another occasion: refused.
select * from tests.db_person(:'u') \gset el_
select tests.db_occasion(:'u', :'el_person_id', 60) as el_occ2 \gset
select tests.db_given(:'u', :'el_person_id', :'el_occ2', 0, 'B0EV3', 'shipped', 'ordered', 60);
select tests.db_saved(:'u', :'el_person_id', 'B0EV3') as el_s \gset
select throws_ok(tests.db_sql(:'u', :'el_person_id', :'el_occasion_id', 'saved', :'el_s', 'B0EV3'),
  'P0001', 'buy_direct_gift: already_bought', 'a product on a live order for another occasion is already bought');
-- Delivered for this same occasion this year: refused.
select * from tests.db_person(:'u') \gset es_
select tests.db_given(:'u', :'es_person_id', :'es_occasion_id', 0, 'B0EV4', 'delivered', 'ordered');
select tests.db_saved(:'u', :'es_person_id', 'B0EV4') as es_s \gset
select throws_ok(tests.db_sql(:'u', :'es_person_id', :'es_occasion_id', 'saved', :'es_s', 'B0EV4'),
  'P0001', 'buy_direct_gift: already_bought', 'a product given for the same occasion this year is already bought');
-- The round approval follows the same rule: delivered for another occasion is fine.
select * from tests.db_person(:'u') \gset ea_
select tests.db_occasion(:'u', :'ea_person_id', 60) as ea_occ2 \gset
select tests.db_given(:'u', :'ea_person_id', :'ea_occ2', 0, 'B0EV5', 'delivered', 'complete', 60);
select tests.db_round(:'u', :'ea_person_id', :'ea_occasion_id', 'awaiting_approval') as ea_round \gset
update concierge.gift_rounds set locked_until = now() + interval '10 minutes' where id = :'ea_round';
insert into concierge.gift_ideas (user_id, round_id, person_id, title, retailer, retailer_product_id, price_cents, est_total_cents,
                                  goods_cents, rank, source, status)
values (:'u', :'ea_round', :'ea_person_id', 'Wool scarf', 'amazon', 'B0EV5', 1000, 1180, 1080, 1, 'generated', 'proposed')
returning id as ea_idea \gset
select lives_ok(format('select * from concierge.approve_round(%L, %L, %L, %L)', :'ea_round', :'u',
                       (select locked_until from concierge.gift_rounds where id = :'ea_round'),
                       jsonb_build_array(tests.db_order() || jsonb_build_object('idea_id', :'ea_idea'))),
  'the round approval takes a product delivered for another occasion');
-- AI ideas still never suggest a product once given (excluded_offers is unchanged).
select ok(exists (select 1 from concierge.excluded_offers(:'eo_person_id', null) x where x.product_id = 'B0EV2'),
  'a delivered product is still kept out of AI ideas');

-- ─── the same product however its id and store are written ─────────────────────────
-- A product id is case-blind (an ASIN saved in lower case is the same ASIN), and a store is
-- the same with or without ".com" (an AI idea may save "walmart.com", a round idea "walmart",
-- a direct buy "Walmart"), as the app compares them.
-- buy_direct_gift for a Walmart product: today's quote and the check both say "Walmart".
create function tests.db_wm_call(p_user uuid, p_person uuid, p_occasion uuid, p_source text, p_source_id uuid, p_product text)
returns jsonb language plpgsql as $$
declare
  v_url text := 'https://www.walmart.com/ip/' || p_product;
  v_check uuid := (concierge.take_direct_buy_check(p_user, p_source, p_source_id) ->> 'check_id')::uuid;
begin
  perform concierge.show_list_buy_check(p_user, v_check, tests.db_charge(), 'Walmart', p_product, v_url);
  perform concierge.use_direct_buy_check(p_user, p_source, p_source_id, v_check);
  return concierge.buy_direct_gift(p_user, p_person, p_occasion, p_source, p_source_id, v_check,
                                   tests.db_idea(p_product) || jsonb_build_object('retailer', 'Walmart', 'product_url', v_url),
                                   tests.db_order(), tests.db_dates(40), now());
end $$;
grant execute on function tests.db_wm_call(uuid, uuid, uuid, text, uuid, text) to service_role;

-- Given in upper case, bought in lower case: the same product.
select * from tests.db_person(:'u') \gset ca_
select tests.db_occasion(:'u', :'ca_person_id', 60) as ca_occ2 \gset
select tests.db_given(:'u', :'ca_person_id', :'ca_occ2', 0, 'B0CASE', 'shipped', 'ordered', 60);
select tests.db_saved(:'u', :'ca_person_id', 'b0case') as ca_s \gset
select throws_ok(tests.db_sql(:'u', :'ca_person_id', :'ca_occasion_id', 'saved', :'ca_s', 'b0case'),
  'P0001', 'buy_direct_gift: already_bought', 'a product given as B0CASE is already bought as b0case');
-- A saved gift whose ASIN was saved in lower case is bought from today's upper-case quote.
select * from tests.db_person(:'u') \gset cl_
select tests.db_saved(:'u', :'cl_person_id', 'b0low') as cl_s \gset
select lives_ok(tests.db_sql(:'u', :'cl_person_id', :'cl_occasion_id', 'saved', :'cl_s', 'B0LOW'),
  'a saved gift with a lower-case ASIN is bought as that ASIN, not refused as changed');
-- An AI idea saved its store as "walmart.com"; a "walmart" order of it is still live: refused.
select * from tests.db_person(:'u') \gset wm_
select tests.db_occasion(:'u', :'wm_person_id', 60) as wm_occ2 \gset
select tests.db_given(:'u', :'wm_person_id', :'wm_occ2', 0, 'WM123', 'shipped', 'ordered', 60) as wm_round \gset
update concierge.gift_ideas set retailer = 'walmart' where round_id = :'wm_round';
insert into concierge.gift_ideas (user_id, person_id, title, retailer, product_url, retailer_product_id, price_cents,
                                  est_total_cents, rank, source, status, reason)
values (:'u', :'wm_person_id', 'Stand mixer', 'walmart.com', 'https://www.walmart.com/ip/WM123', 'WM123', 1000, 1180, 1,
        'generated', 'proposed', 'She bakes')
returning id as wm_ai \gset
select throws_ok(format('select tests.db_wm_call(%L, %L, %L, ''idea'', %L, ''WM123'')', :'u', :'wm_person_id',
                        :'wm_occasion_id', :'wm_ai'),
  'P0001', 'buy_direct_gift: already_bought', 'a walmart.com AI idea on a live walmart order is already bought');
-- And the order saved "walmart.com": a Walmart buy of the same product is refused too.
select * from tests.db_person(:'u') \gset wd_
select tests.db_occasion(:'u', :'wd_person_id', 60) as wd_occ2 \gset
select tests.db_given(:'u', :'wd_person_id', :'wd_occ2', 0, 'WM456', 'shipped', 'ordered', 60) as wd_round \gset
update concierge.gift_ideas set retailer = 'walmart.com' where round_id = :'wd_round';
select tests.db_saved(:'u', :'wd_person_id', 'WM456') as wd_s \gset
select throws_ok(format('select tests.db_wm_call(%L, %L, %L, ''saved'', %L, ''WM456'')', :'u', :'wd_person_id',
                        :'wd_occasion_id', :'wd_s'),
  'P0001', 'buy_direct_gift: already_bought', 'a Walmart buy of a product on a live walmart.com order is already bought');
-- An AI idea saved as "walmart", on a live "www.walmart.com" order: refused.
select * from tests.db_person(:'u') \gset ww_
select tests.db_occasion(:'u', :'ww_person_id', 60) as ww_occ2 \gset
select tests.db_given(:'u', :'ww_person_id', :'ww_occ2', 0, 'WM321', 'shipped', 'ordered', 60) as ww_round \gset
update concierge.gift_ideas set retailer = 'www.walmart.com' where round_id = :'ww_round';
insert into concierge.gift_ideas (user_id, person_id, title, retailer, product_url, retailer_product_id, price_cents,
                                  est_total_cents, rank, source, status, reason)
values (:'u', :'ww_person_id', 'Stand mixer', 'walmart', 'https://www.walmart.com/ip/WM321', 'WM321', 1000, 1180, 1,
        'generated', 'proposed', 'She bakes')
returning id as ww_ai \gset
select throws_ok(format('select tests.db_wm_call(%L, %L, %L, ''idea'', %L, ''WM321'')', :'u', :'ww_person_id',
                        :'ww_occasion_id', :'ww_ai'),
  'P0001', 'buy_direct_gift: already_bought', 'a walmart AI idea on a live www.walmart.com order is already bought');
-- The round approval reads the store the same way: a walmart round idea of a product on a
-- live walmart.com order is refused.
select * from tests.db_person(:'u') \gset ap_
select tests.db_occasion(:'u', :'ap_person_id', 60) as ap_occ2 \gset
select tests.db_given(:'u', :'ap_person_id', :'ap_occ2', 0, 'WM789', 'shipped', 'ordered', 60) as ap_given \gset
update concierge.gift_ideas set retailer = 'walmart.com' where round_id = :'ap_given';
select tests.db_round(:'u', :'ap_person_id', :'ap_occasion_id', 'awaiting_approval') as ap_round \gset
update concierge.gift_rounds set locked_until = now() + interval '10 minutes' where id = :'ap_round';
insert into concierge.gift_ideas (user_id, round_id, person_id, title, retailer, retailer_product_id, price_cents, est_total_cents,
                                  goods_cents, rank, source, status)
values (:'u', :'ap_round', :'ap_person_id', 'Stand mixer', 'walmart', 'wm789', 1000, 1180, 1080, 1, 'generated', 'proposed')
returning id as ap_idea \gset
select throws_ok(format('select * from concierge.approve_round(%L, %L, %L, %L)', :'ap_round', :'u',
                        (select locked_until from concierge.gift_rounds where id = :'ap_round'),
                        jsonb_build_array(tests.db_order() || jsonb_build_object('idea_id', :'ap_idea'))),
  'P0001', 'approve_round: already_bought', 'the round approval refuses a walmart wm789 already on a walmart.com WM789 order');
-- A Walmart AI idea is bought from its walmart.com/ip link, its store saved any of these ways.
select * from tests.db_person(:'u') \gset wa_
insert into concierge.gift_ideas (user_id, person_id, title, retailer, product_url, retailer_product_id, price_cents,
                                  est_total_cents, rank, source, status, reason)
values (:'u', :'wa_person_id', 'Stand mixer', 'walmart', 'https://www.walmart.com/ip/123', '123', 1000, 1180, 1,
        'generated', 'proposed', 'She bakes')
returning id as wa_ai \gset
select lives_ok(format('select tests.db_wm_call(%L, %L, %L, ''idea'', %L, ''123'')', :'u', :'wa_person_id',
                       :'wa_occasion_id', :'wa_ai'),
  'a walmart AI idea with a walmart.com/ip link is bought as the Walmart product');
select * from tests.db_person(:'u') \gset wb_
insert into concierge.gift_ideas (user_id, person_id, title, retailer, product_url, retailer_product_id, price_cents,
                                  est_total_cents, rank, source, status, reason)
values (:'u', :'wb_person_id', 'Stand mixer', 'www.walmart.com', 'https://www.walmart.com/ip/124', '124', 1000, 1180, 1,
        'generated', 'proposed', 'She bakes')
returning id as wb_ai \gset
select lives_ok(format('select tests.db_wm_call(%L, %L, %L, ''idea'', %L, ''124'')', :'u', :'wb_person_id',
                       :'wb_occasion_id', :'wb_ai'),
  'a www.walmart.com AI idea is bought as the Walmart product');
-- The on_list backstop reads an "amazon.com" quote as Amazon: its ASIN finds the list gift
-- even when its link (a search link) names no ASIN.
create function tests.db_store_call(p_user uuid, p_person uuid, p_occasion uuid, p_source uuid, p_product text,
                                    p_store text, p_url text)
returns jsonb language plpgsql as $$
declare v_check uuid := (concierge.take_direct_buy_check(p_user, 'saved', p_source) ->> 'check_id')::uuid;
begin
  perform concierge.show_list_buy_check(p_user, v_check, tests.db_charge(), p_store, p_product, p_url);
  perform concierge.use_direct_buy_check(p_user, 'saved', p_source, v_check);
  return concierge.buy_direct_gift(p_user, p_person, p_occasion, 'saved', p_source, v_check,
                                   tests.db_idea(p_product) || jsonb_build_object('retailer', p_store, 'product_url', p_url),
                                   tests.db_order(), tests.db_dates(40), now());
end $$;
grant execute on function tests.db_store_call(uuid, uuid, uuid, uuid, text, text, text) to service_role;
insert into lists.list_items (list_id, position, name, price_cents, product_url)
values (:'list_id', 3, 'Kettle', 1000, 'https://www.amazon.com/dp/B0ONLIST01');
select tests.db_saved(:'u', :'l_person', 'B0ONLIST01') as ol_s \gset
select throws_ok(format('select tests.db_store_call(%L, %L, %L, %L, ''B0ONLIST01'', ''amazon.com'', ''https://www.amazon.com/s?k=kettle'')',
                        :'u', :'l_person', :'l_occ', :'ol_s'),
  'P0001', 'buy_direct_gift: on_list', 'an amazon.com quote of a product on the person''s list is refused as on_list');

-- ─── refusals: nothing bought, nothing written ─────────────────────────────────────
-- Not the buyer's, or gone.
select * from tests.db_person(:'other') \gset op_
select tests.db_ai(:'other', :'op_person_id', 'B0OP') as op_ai \gset
select tests.db_saved(:'other', :'op_person_id', 'B0OP') as op_saved \gset
select * from tests.db_person(:'u') \gset x_
select throws_ok(tests.db_sql(:'u', :'x_person_id', :'x_occasion_id', 'idea', :'op_ai', 'B0OP'),
  'P0001', 'buy_direct_gift: not_yours', 'another user''s AI idea is refused');
select throws_ok(tests.db_sql(:'u', :'x_person_id', :'x_occasion_id', 'saved', :'op_saved', 'B0OP'),
  'P0001', 'buy_direct_gift: not_yours', 'another user''s saved gift is refused');
select throws_ok(tests.db_sql(:'u', :'op_person_id', :'op_occasion_id', 'idea', :'op_ai', 'B0OP'),
  'P0001', 'buy_direct_gift: not_yours', 'another user''s person is refused');
select * from tests.db_person(:'u') \gset y_
select tests.db_ai(:'u', :'y_person_id', 'B0Y') as y_ai \gset
select throws_ok(tests.db_sql(:'u', :'x_person_id', :'x_occasion_id', 'idea', :'y_ai', 'B0Y'),
  'P0001', 'buy_direct_gift: not_yours', 'an idea for another of the buyer''s people is refused');
select throws_ok(tests.db_sql(:'u', :'x_person_id', :'y_occasion_id', 'idea', :'y_ai', 'B0Y'),
  'P0001', 'buy_direct_gift: not_yours', 'an occasion of another person is refused');
-- An idea run replaced the ideas between Buy and Buy now.
select tests.db_check(:'u', 'idea', :'y_ai', 'B0Y') as y_check \gset
delete from concierge.gift_ideas where id = :'y_ai';
select throws_ok(format('select concierge.buy_direct_gift(%L, %L, %L, ''idea'', %L, %L, %L, %L, %L, now())', :'u', :'y_person_id',
                        :'y_occasion_id', :'y_ai', :'y_check', tests.db_idea('B0Y'), tests.db_order(), tests.db_dates()),
  'P0001', 'buy_direct_gift: gone', 'an AI idea an idea run replaced is gone');
select tests.db_saved(:'u', :'y_person_id', 'B0YS') as y_saved \gset
select tests.db_check(:'u', 'saved', :'y_saved', 'B0YS') as y_scheck \gset
delete from concierge.saved_gifts where id = :'y_saved';
select throws_ok(format('select concierge.buy_direct_gift(%L, %L, %L, ''saved'', %L, %L, %L, %L, %L, now())', :'u', :'y_person_id',
                        :'y_occasion_id', :'y_saved', :'y_scheck', tests.db_idea('B0YS'), tests.db_order(), tests.db_dates()),
  'P0001', 'buy_direct_gift: gone', 'a saved gift that was removed is gone');
-- An AI idea the buyer rejected on Gift ideas.
select tests.db_ai(:'u', :'y_person_id', 'B0YX') as y_rej \gset
update concierge.gift_ideas set status = 'rejected' where id = :'y_rej';
select throws_ok(tests.db_sql(:'u', :'y_person_id', :'y_occasion_id', 'idea', :'y_rej', 'B0YX'),
  'P0001', 'buy_direct_gift: gone', 'a rejected AI idea is gone');
-- An AI idea now on a round is the round's, not Gift ideas'.
select tests.db_round(:'u', :'y_person_id', :'y_occasion_id', 'awaiting_approval') as y_round \gset
insert into concierge.gift_ideas (user_id, round_id, person_id, title, retailer, retailer_product_id, price_cents, est_total_cents,
                                  rank, source, status)
values (:'u', :'y_round', :'y_person_id', 'Round idea', 'amazon', 'B0YR', 1000, 1180, 1, 'generated', 'proposed')
returning id as y_rai \gset
select throws_ok(tests.db_sql(:'u', :'y_person_id', :'y_occasion_id', 'idea', :'y_rai', 'B0YR'),
  'P0001', 'buy_direct_gift: gone', 'a round''s idea isn''t bought directly (round approval)');

-- The product and the price.
select * from tests.db_person(:'u') \gset m_
select tests.db_ai(:'u', :'m_person_id', 'B0M') as m_ai \gset
select throws_ok(tests.db_sql(:'u', :'m_person_id', :'m_occasion_id', 'idea', :'m_ai', 'B0M', 40, tests.db_charge() - 1),
  'P0001', 'buy_direct_gift: price_changed', 'a card charge above the M shown is refused');
select is((select count(*)::int from concierge.gift_rounds where person_id = :'m_person_id'), 0, '... and leaves no round behind');
select is((select count(*)::int from concierge.gift_ideas where person_id = :'m_person_id' and source = 'direct'), 0,
  '... nor a direct idea');
select throws_ok(tests.db_sql(:'u', :'m_person_id', :'m_occasion_id', 'idea', :'m_ai', 'B0M', 40, null, null, 'B0OTHER'),
  'P0001', 'buy_direct_gift: changed', 'a quote for another product than the one shown is refused');
select throws_ok(tests.db_sql(:'u', :'m_person_id', :'m_occasion_id', 'idea', :'m_ai', 'B0OTHER'),
  'P0001', 'buy_direct_gift: changed', 'a product that isn''t the AI idea''s is refused, even shown and quoted');
select tests.db_saved(:'u', :'m_person_id', 'B0MS') as m_saved \gset
select throws_ok(tests.db_sql(:'u', :'m_person_id', :'m_occasion_id', 'saved', :'m_saved', 'B0OTHER'),
  'P0001', 'buy_direct_gift: changed', 'a product that isn''t the saved gift''s is refused');
-- A check shown from a price nobody looked up live (no product id), then a live quote.
select (concierge.take_direct_buy_check(:'u', 'idea', :'m_ai') ->> 'check_id') as m_unl \gset
select concierge.show_list_buy_check(:'u', :'m_unl', tests.db_charge(), 'Amazon', null, 'https://www.amazon.com/dp/B0M');
select concierge.use_direct_buy_check(:'u', 'idea', :'m_ai', :'m_unl');
select throws_ok(format('select concierge.buy_direct_gift(%L, %L, %L, ''idea'', %L, %L, %L, %L, %L, now())', :'u', :'m_person_id',
                        :'m_occasion_id', :'m_ai', :'m_unl', tests.db_idea('B0M'), tests.db_order(), tests.db_dates()),
  'P0001', 'buy_direct_gift: unsupported', 'a check that wasn''t priced live is refused');
select throws_ok(format('select concierge.buy_direct_gift(%L, %L, %L, ''idea'', %L, %L, %L, %L, %L, now())', :'u', :'m_person_id',
                        :'m_occasion_id', :'m_ai', tests.db_check(:'u', 'idea', :'m_ai', 'B0M'),
                        tests.db_idea('B0M') || '{"retailer_product_id": null}', tests.db_order(), tests.db_dates()),
  'P0001', 'buy_direct_gift: unsupported', 'a quote with no product id (a store Zinc can only check) is refused');
select throws_ok(format('select concierge.buy_direct_gift(%L, %L, %L, ''idea'', %L, %L, %L, %L, %L, now())', :'u', :'m_person_id',
                        :'m_occasion_id', :'m_ai', (concierge.take_direct_buy_check(:'u', 'idea', :'m_ai') ->> 'check_id'),
                        tests.db_idea('B0M'), tests.db_order(), tests.db_dates()),
  'P0001', 'buy_direct_gift: check', 'a check Buy now hasn''t used is refused');
select throws_ok(format('select concierge.buy_direct_gift(%L, %L, %L, ''saved'', %L, %L, %L, %L, %L, now())', :'u', :'m_person_id',
                        :'m_occasion_id', :'m_ai', tests.db_check(:'u', 'idea', :'m_ai', 'B0M'),
                        tests.db_idea('B0M'), tests.db_order(), tests.db_dates()),
  'P0001', 'buy_direct_gift: check', 'a check for another source is refused');
select throws_ok(format('select concierge.buy_direct_gift(%L, %L, %L, ''idea'', %L, %L, %L, %L, %L, now())', :'u', :'m_person_id',
                        :'m_occasion_id', :'m_ai', tests.db_check(:'u', 'idea', :'y_rai', 'B0M'),
                        tests.db_idea('B0M'), tests.db_order(), tests.db_dates()),
  'P0001', 'buy_direct_gift: check', 'another gift''s check is refused');
select throws_ok(format('select concierge.buy_list_gift(%L, %L, %L, null, %L, %L, %L, %L, now())', :'u', :'m_person_id', :'m_occasion_id',
                        tests.db_check(:'u', 'idea', :'m_ai', 'B0M'), tests.db_dates(), tests.db_idea('B0M'), tests.db_order()),
  'P0001', 'buy_list_gift: check', 'a direct check can''t buy as a list buy with no list gift');
-- The approval's own refusals come back as buy_direct_gift's codes.
select throws_ok(format('select concierge.buy_direct_gift(%L, %L, %L, ''idea'', %L, %L, %L, %L, %L, now())', :'u', :'m_person_id',
                        :'m_occasion_id', :'m_ai', tests.db_check(:'u', 'idea', :'m_ai', 'B0M'),
                        tests.db_idea('B0M'), tests.db_order() || '{"margin_cents": 99}', tests.db_dates()),
  'P0001', 'buy_direct_gift: fees_changed', 'fees that changed between Buy and Buy now are refused by code');

-- Every refusal of the shared round step, through the direct path.
create function tests.db_refused(p_status text, p_order_status text default null, p_mode text default 'connect')
returns text language plpgsql as $$
declare v_user uuid := (select id from auth.users where email = 'db-buyer@example.com'); v_person uuid; v_occasion uuid; v_round uuid;
begin
  select person_id, occasion_id into v_person, v_occasion from tests.db_person(v_user);
  v_round := tests.db_round(v_user, v_person, v_occasion, p_status);
  if p_order_status is not null then
    perform tests.db_round_order(v_round, p_order_status, p_mode);
  end if;
  return tests.db_sql(v_user, v_person, v_occasion, 'idea', tests.db_ai(v_user, v_person, 'B0RF'), 'B0RF');
end $$;
grant execute on function tests.db_refused(text, text, text) to service_role;

select throws_ok(tests.db_refused('ordered', 'held'), 'P0001', 'buy_direct_gift: busy', 'busy while another gift is held');
select throws_ok(tests.db_refused('generating'), 'P0001', 'buy_direct_gift: generating', 'refused while ideas are being found');
select throws_ok(tests.db_refused('delivered', 'delivered'), 'P0001', 'buy_direct_gift: arrived', 'refused once the gift arrived');
select throws_ok(tests.db_refused('skipped'), 'P0001', 'buy_direct_gift: closed', 'refused on a skipped round');
select throws_ok(tests.db_refused('ordered', 'placed', 'zinc_wallet'), 'P0001', 'buy_direct_gift: wallet',
  'refused next to a live wallet order');
select * from tests.db_person(:'w') \gset w_
select tests.db_ai(:'w', :'w_person_id', 'B0W') as w_ai \gset
select throws_ok(tests.db_sql(:'w', :'w_person_id', :'w_occasion_id', 'idea', :'w_ai', 'B0W'), 'P0001', 'buy_direct_gift: wallet',
  'a wallet buyer can''t buy directly');
select * from tests.db_person(:'u') \gset cl_
select tests.db_round(:'u', :'cl_person_id', :'cl_occasion_id', 'ordered') as cl_round \gset
update concierge.gift_rounds set closed_at = now() where id = :'cl_round';
select tests.db_ai(:'u', :'cl_person_id', 'B0CL') as cl_ai \gset
select throws_ok(tests.db_sql(:'u', :'cl_person_id', :'cl_occasion_id', 'idea', :'cl_ai', 'B0CL'), 'P0001', 'buy_direct_gift: closed',
  'refused on a closed round');
select * from tests.db_person(:'u') \gset ps_
select tests.db_round(:'u', :'ps_person_id', :'ps_occasion_id', 'awaiting_approval') as ps_round \gset
update concierge.gift_rounds set ship_by_deadline = tests.db_today() where id = :'ps_round';
select tests.db_ai(:'u', :'ps_person_id', 'B0PS') as ps_ai \gset
select throws_ok(tests.db_sql(:'u', :'ps_person_id', :'ps_occasion_id', 'idea', :'ps_ai', 'B0PS'), 'P0001', 'buy_direct_gift: past_ship_by',
  'refused on the round''s ship-by day');
select throws_ok(tests.db_sql(:'u', :'m_person_id', :'m_occasion_id', 'idea', :'m_ai', 'B0M', 40, null,
                              tests.db_dates() || jsonb_build_object('occasion_date', tests.db_today() + 41)),
  'P0001', 'buy_direct_gift: bad_dates', 'refused for a date that isn''t the occasion''s next one');

-- The switches: its own, and the list buy's, which covers it. A Buy page already open
-- (its check taken and used while on) is refused at Buy now.
select tests.db_check(:'u', 'idea', :'m_ai', 'B0M') as m_off1 \gset
select tests.db_check(:'u', 'idea', :'m_ai', 'B0M') as m_off2 \gset
update concierge.app_settings set value = '0' where key = 'direct_buy_enabled';
select throws_ok(format('select concierge.buy_direct_gift(%L, %L, %L, ''idea'', %L, %L, %L, %L, %L, now())', :'u', :'m_person_id',
                        :'m_occasion_id', :'m_ai', :'m_off1', tests.db_idea('B0M'), tests.db_order(), tests.db_dates()),
  'P0001', 'buy_direct_gift: off', 'refused with direct_buy_enabled 0');
update concierge.app_settings set value = '1' where key = 'direct_buy_enabled';
update concierge.app_settings set value = '0' where key = 'list_buy_enabled';
select throws_ok(format('select concierge.buy_direct_gift(%L, %L, %L, ''idea'', %L, %L, %L, %L, %L, now())', :'u', :'m_person_id',
                        :'m_occasion_id', :'m_ai', :'m_off2', tests.db_idea('B0M'), tests.db_order(), tests.db_dates()),
  'P0001', 'buy_direct_gift: off', 'refused with list_buy_enabled 0');
update concierge.app_settings set value = '1' where key = 'list_buy_enabled';
select is((select count(*)::int from concierge.gift_rounds where person_id = :'m_person_id'), 0, 'no refusal left a round');

-- ─── buy_list_gift: its own checks still come before the round's ───────────────────
insert into public.people (user_id, name, relationship) values (:'u', 'Jen', 'friend') returning id as ro_person \gset
select tests.db_occasion(:'u', :'ro_person', 40) as ro_occ \gset
select tests.db_round(:'u', :'ro_person', :'ro_occ', 'awaiting_approval') as ro_round \gset
update concierge.gift_rounds set locked_until = now() + interval '5 minutes' where id = :'ro_round';
insert into lists.list_items (list_id, position, name, price_cents, product_url)
values (:'list_id', 1, 'Unshared', 1000, 'https://www.amazon.com/dp/B0UN') returning id as i_un \gset
select (concierge.take_list_buy_check(:'u', :'i_un') ->> 'check_id') as ro_check \gset
select concierge.show_list_buy_check(:'u', :'ro_check', tests.db_charge(), 'amazon', 'B0UN', 'https://www.amazon.com/dp/B0UN');
select concierge.use_list_buy_check(:'u', :'i_un', :'ro_check');
select throws_ok(format('select concierge.buy_list_gift(%L, %L, %L, %L, %L, %L, %L, %L, now())', :'u', :'ro_person', :'ro_occ', :'i_un',
                        :'ro_check', tests.db_dates(), tests.db_idea('B0UN') || '{"retailer": "amazon"}', tests.db_order()),
  'P0001', 'buy_list_gift: not_shared', 'an unshared gift on a busy round is not_shared, as before');
-- And a missing setting is still raised as it is, not as a code.
delete from concierge.app_settings where key = 'round_lock_minutes';
select throws_ok(tests.db_sql(:'u', :'m_person_id', :'m_occasion_id', 'idea', :'m_ai', 'B0M'), '22023', null,
  'a missing setting is an error, never a refusal code');

select * from finish();
rollback;
