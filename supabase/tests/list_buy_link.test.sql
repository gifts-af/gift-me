-- Buying from a list (T104), review fixes: the gift's link on its price check, a second
-- paid lookup counted within one check, and the server reading a new round's budget.
begin;
\ir _helpers.psql
select plan(16);

-- The figures below were written for fee parts of 65 + 35 cents (margin_cents 100); pinned so
-- a later change to the settings doesn't move them.
update concierge.app_settings set value = '65' where key = 'fee_part_ai_cents';
update concierge.app_settings set value = '35' where key = 'fee_part_running_cents';

update concierge.app_settings set value = '1' where key in ('zinc_ordering_enabled', 'connect_enabled', 'list_buy_enabled');

select tests.create_user('lbl-buyer@example.com', 'Aaron') as u \gset
insert into concierge.accounts (user_id, paid_features, buyer_phone, funding_mode, stripe_customer_id, stripe_payment_method_id)
values (:'u', true, '5555550100', 'connect', 'cus_1', 'pm_1');
select tests.create_user('lbl-other@example.com', 'Olive') as other \gset
select tests.create_user('lbl-jen@example.com', 'Jennifer') as jen \gset
insert into lists.lists (owner_id, title) values (:'jen', 'Jen''s socks') returning id as list_id \gset

-- A gift on Jen's list at a store Zinc can only check.
insert into lists.list_items (list_id, position, name, price_cents, product_url)
values (:'list_id', 0, 'Fuzzy socks', 1800, 'https://www.target.com/p/socks') returning id as item \gset

insert into public.people (user_id, name, relationship) values (:'u', 'Jen', 'friend') returning id as person \gset
insert into lists.person_links (person_id, buyer_id, list_id, share_token)
select :'person', :'u', l.id, l.share_token from lists.lists l where l.id = :'list_id';
insert into concierge.occasions (user_id, person_id, kind, month, day)
select :'u', :'person', 'birthday', extract(month from d)::int, extract(day from d)::int
  from (select (now() at time zone 'utc')::date + 40 as d) x
returning id as occasion \gset

create function tests.lbl_dates() returns jsonb language sql as $$
  select jsonb_build_object('occasion_year', extract(year from d)::int, 'occasion_date', d,
                            'ship_by_deadline', d - 9, 'start_date', (now() at time zone 'utc')::date, 'late', true)
    from (select (now() at time zone 'utc')::date + 40 as d) x;
$$;
-- Today's quote: priced from the list (no product id) unless a product id is given.
create function tests.lbl_idea(p_url text, p_product text default null) returns jsonb language sql as $$
  select jsonb_build_object('title', 'Fuzzy socks', 'retailer', 'Target', 'product_url', p_url,
                            'retailer_product_id', p_product, 'price_cents', 1800, 'est_shipping_cents', 0,
                            'est_tax_cents', 144, 'est_total_cents', 2044, 'goods_cents', 1944, 'handling_days_max', 0,
                            'delivery_days_min', 7, 'delivery_days_max', 7, 'over_budget', false);
$$;
create function tests.lbl_order() returns jsonb language sql as $$
  select jsonb_build_object('max_price_cents', 2100, 'ship_to', 'recipient', 'address_source', 'own',
                            'address', jsonb_build_object('recipient_first_name', 'Jen', 'recipient_last_name', 'Allen',
                                                          'address_line1', '12 Oak St', 'city', 'Dayton', 'state', 'OH',
                                                          'zip', '45402', 'country', 'US'),
                            'margin_cents', 100, 'zinc_fee_cents', 100, 'card_fee_bps', 290, 'card_fee_fixed_cents', 30);
$$;
-- A check shown with this product id and link, then used.
create function tests.lbl_check(p_user uuid, p_item uuid, p_product text, p_url text) returns uuid language plpgsql as $$
declare v_id uuid := (concierge.take_list_buy_check(p_user, p_item) ->> 'check_id')::uuid;
begin
  perform concierge.show_list_buy_check(p_user, v_id, 5000, 'Target', p_product, p_url);
  perform concierge.use_list_buy_check(p_user, p_item, v_id);
  return v_id;
end $$;
grant execute on all functions in schema tests to anon, authenticated, service_role;

-- ─── who can call what ─────────────────────────────────────────────────────────
select ok(not exists (
    select 1 from unnest(array['concierge.count_list_buy_lookup(uuid, uuid)',
                               'concierge.show_list_buy_check(uuid, uuid, integer, text, text, text, integer, integer)',
                               'concierge.occasion_budget_cents(uuid)']) f,
                  unnest(array['public', 'anon', 'authenticated']) r
     where has_function_privilege(r, f, 'execute')),
  'nobody signed in, no visitor and not public can call the new or changed functions');
select ok(has_function_privilege('service_role', 'concierge.count_list_buy_lookup(uuid, uuid)', 'execute')
          and has_function_privilege('service_role', 'concierge.show_list_buy_check(uuid, uuid, integer, text, text, text, integer, integer)', 'execute')
          and has_function_privilege('service_role', 'concierge.occasion_budget_cents(uuid)', 'execute'),
  'the server can count a lookup, show a check and read a new round''s budget');

-- ─── the link on the check ─────────────────────────────────────────────────────
select (concierge.take_list_buy_check(:'u', :'item') ->> 'check_id') as k \gset
select concierge.show_list_buy_check(:'u', :'k', 5000, 'Target', null, 'https://www.target.com/p/socks');
select is((select product_url from concierge.list_buy_checks where id = :'k'), 'https://www.target.com/p/socks',
  'showing saves the gift''s link');
select throws_ok(format('select concierge.show_list_buy_check(%L, %L, 5000, ''Target'', null, ''https://www.target.com/p/other'')', :'u', :'k'),
  'P0001', 'show_list_buy_check: check', 'the link shown can''t be changed afterwards');

-- ─── a second paid lookup within one check ─────────────────────────────────────
select is(concierge.count_list_buy_lookup(:'u', :'k'), null, 'a second lookup with room is counted');
select is((select lookups from concierge.list_buy_checks where id = :'k'), 2, 'on the check it belongs to');
select throws_ok(format('select concierge.count_list_buy_lookup(%L, %L)', :'other', :'k'),
  'P0001', 'count_list_buy_lookup: check', 'another buyer''s check can''t be counted on');
insert into concierge.list_buy_checks (user_id, list_item_id)
select :'u', :'item' from generate_series(1, concierge.setting_int('list_buy_checks_per_day') - 2);
select is(concierge.count_list_buy_lookup(:'u', :'k'), 'user_limit', 'at the daily limit it''s refused');
select is((select lookups from concierge.list_buy_checks where id = :'k'), 2, 'and nothing is counted');
delete from concierge.list_buy_checks where user_id = :'u' and id <> :'k';
-- Everyone's limit: other buyers' lookups fill the day.
insert into concierge.list_buy_checks (user_id, list_item_id)
select :'other', :'item'
  from generate_series(1, concierge.setting_int('list_buy_checks_per_day_total')
                          - (select coalesce(sum(lookups), 0)::int from concierge.list_buy_checks where created_at >= now() - interval '1 day'));
select is(concierge.count_list_buy_lookup(:'u', :'k'), 'total_limit', 'past everyone''s daily limit it''s refused too');
delete from concierge.list_buy_checks where user_id in (:'u', :'other');

-- ─── buy_list_gift compares the link when there's no live product id ──────────
select throws_ok(
  format('select concierge.buy_list_gift(%L, %L, %L, %L, %L, %L, %L, %L, now())', :'u', :'person', :'occasion', :'item',
         tests.lbl_check(:'u', :'item', null, 'https://www.target.com/p/socks'), tests.lbl_dates(),
         tests.lbl_idea('https://www.target.com/p/slippers'), tests.lbl_order()),
  'P0001', 'buy_list_gift: changed', 'a check-only gift whose link was edited is refused as changed');
select is((select count(*)::int from concierge.gift_rounds where person_id = :'person'), 0, 'and nothing is written');
select throws_ok(
  format('select concierge.buy_list_gift(%L, %L, %L, %L, %L, %L, %L, %L, now())', :'u', :'person', :'occasion', :'item',
         tests.lbl_check(:'u', :'item', 'P1', 'https://www.target.com/p/socks'), tests.lbl_dates(),
         tests.lbl_idea('https://www.target.com/p/socks', 'P2'), tests.lbl_order()),
  'P0001', 'buy_list_gift: changed', 'two live prices for different products are refused as changed');
-- Priced live at Buy, from the list at Buy now, same link: the same gift.
select lives_ok(
  format('select concierge.buy_list_gift(%L, %L, %L, %L, %L, %L, %L, %L, now())', :'u', :'person', :'occasion', :'item',
         tests.lbl_check(:'u', :'item', 'P1', 'https://www.target.com/p/socks'), tests.lbl_dates(),
         tests.lbl_idea('https://www.target.com/p/socks'), tests.lbl_order()),
  'a gift priced live at Buy and from its list at Buy now, same link, is bought');
select is((select count(*)::int from concierge.orders o join concierge.gift_rounds r on r.id = o.round_id
            where r.person_id = :'person' and o.list_buy), 1, 'one list_buy order');

-- Priced from the list at Buy, live at Buy now, same link: the same gift too. (The first
-- gift is out of the way: its lease given back and its order cancelled.)
update concierge.gift_rounds set locked_until = null where person_id = :'person';
update concierge.orders set status = 'cancelled', hold_reason = null
 where round_id in (select id from concierge.gift_rounds where person_id = :'person');
insert into lists.list_items (list_id, position, name, price_cents, product_url)
values (:'list_id', 1, 'Wool hat', 1800, 'https://www.target.com/p/hat') returning id as item2 \gset
select lives_ok(
  format('select concierge.buy_list_gift(%L, %L, %L, %L, %L, %L, %L, %L, now())', :'u', :'person', :'occasion', :'item2',
         tests.lbl_check(:'u', :'item2', null, 'https://www.target.com/p/hat'), tests.lbl_dates(),
         tests.lbl_idea('https://www.target.com/p/hat', 'P9'), tests.lbl_order()),
  'a gift priced from its list at Buy and live at Buy now, same link, is bought');

select * from finish();
rollback;
