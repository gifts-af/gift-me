-- The Buy sheet's price check keeps the item price and shipping it was shown with, and its
-- "never more than" can be re-saved for another ship-to (reshow_list_buy_check), only on the
-- buyer's own fresh, shown, unused check for the same gift. The old six-argument show still
-- works, so the app deployed before this migration is unchanged.
begin;
\ir _helpers.psql
select plan(39);

-- The figures below were written for fee parts of 65 + 35 cents (margin_cents 100); pinned so
-- a later change to the settings doesn't move them.
update concierge.app_settings set value = '65' where key = 'fee_part_ai_cents';
update concierge.app_settings set value = '35' where key = 'fee_part_running_cents';
update concierge.app_settings set value = '1'
 where key in ('zinc_ordering_enabled', 'connect_enabled', 'list_buy_enabled', 'direct_buy_enabled');

select tests.create_user('lbp-buyer@example.com', 'Aaron') as u \gset
insert into concierge.accounts (user_id, paid_features, buyer_phone, funding_mode, stripe_customer_id, stripe_payment_method_id)
values (:'u', true, '5555550100', 'connect', 'cus_1', 'pm_1');
select tests.create_user('lbp-other@example.com', 'Olive') as other \gset
select tests.create_user('lbp-jen@example.com', 'Jennifer') as jen \gset
insert into lists.lists (owner_id, title) values (:'jen', 'Jen''s list') returning id as list_id \gset
insert into lists.list_items (list_id, position, name, price_cents, product_url)
values (:'list_id', 0, 'Fuzzy socks', 5000, 'https://www.amazon.com/dp/B0PRICE001') returning id as item \gset
insert into lists.list_items (list_id, position, name, price_cents, product_url)
values (:'list_id', 1, 'Wool hat', 5000, 'https://www.amazon.com/dp/B0PRICE002') returning id as item2 \gset

insert into public.people (user_id, name, relationship) values (:'u', 'Jen', 'friend') returning id as person \gset
insert into lists.person_links (person_id, buyer_id, list_id, share_token)
select :'person', :'u', l.id, l.share_token from lists.lists l where l.id = :'list_id';
insert into concierge.occasions (user_id, person_id, kind, month, day)
select :'u', :'person', 'birthday', extract(month from d)::int, extract(day from d)::int
  from (select (now() at time zone 'utc')::date + 40 as d) x
returning id as occasion \gset

-- A list check, shown with a price.
create function tests.lbp_shown(p_user uuid, p_item uuid) returns uuid language plpgsql as $$
declare v_id uuid := (concierge.take_list_buy_check(p_user, p_item) ->> 'check_id')::uuid;
begin
  perform concierge.show_list_buy_check(p_user, v_id, 5800, 'Amazon', 'B0PRICE001', null, 5000, 0);
  return v_id;
end $$;
create function tests.lbp_reshow(p_user uuid, p_check uuid, p_source text, p_source_id uuid, p_cents int)
returns text language sql as $$
  select format('select concierge.reshow_list_buy_check(%L, %L, %L, %L, %s)', p_user, p_check, p_source, p_source_id, p_cents);
$$;
grant execute on all functions in schema tests to anon, authenticated, service_role;

-- ─── who can call it ───────────────────────────────────────────────────────────
select ok(not exists (
    select 1 from unnest(array['concierge.reshow_list_buy_check(uuid, uuid, text, uuid, integer)',
                               'concierge.show_list_buy_check(uuid, uuid, integer, text, text, text, integer, integer)']) f,
                  unnest(array['public', 'anon', 'authenticated']) r
     where has_function_privilege(r, f, 'execute')),
  'nobody signed in, no visitor and not public can show or re-show a check');
select ok(has_function_privilege('service_role', 'concierge.reshow_list_buy_check(uuid, uuid, text, uuid, integer)', 'execute')
          and has_function_privilege('service_role', 'concierge.show_list_buy_check(uuid, uuid, integer, text, text, text, integer, integer)', 'execute'),
  'the server can show and re-show a check');

-- ─── the price on the check ────────────────────────────────────────────────────
select tests.lbp_shown(:'u', :'item') as k \gset
select is((select row(price_cents, shipping_cents, shown_max_cents)::text from concierge.list_buy_checks where id = :'k'),
  '(5000,0,5800)', 'showing saves the price and shipping with the never more than');
select lives_ok(format('select concierge.show_list_buy_check(%L, %L, 5800, ''Amazon'', ''B0PRICE001'', null, 5000, 0)', :'u', :'k'),
  'showing the same figures again is fine');
select throws_ok(format('select concierge.show_list_buy_check(%L, %L, 5800, ''Amazon'', ''B0PRICE001'', null, 5001, 0)', :'u', :'k'),
  'P0001', 'show_list_buy_check: check', 'the price shown can''t be changed afterwards');
select throws_ok(format('select concierge.show_list_buy_check(%L, %L, 5800, ''Amazon'', ''B0PRICE001'', null, 5000, 99)', :'u', :'k'),
  'P0001', 'show_list_buy_check: check', 'nor the shipping');
select throws_ok(format('select concierge.show_list_buy_check(%L, %L, 5800, ''Amazon'', ''B0PRICE001'', null, -1, 0)',
                        :'u', (concierge.take_list_buy_check(:'u', :'item') ->> 'check_id')),
  '23514', null, 'a negative price is refused by the table');

-- The app deployed before this migration shows with six arguments: unchanged, no price saved.
select (concierge.take_list_buy_check(:'u', :'item') ->> 'check_id') as old \gset
select lives_ok(format('select concierge.show_list_buy_check(%L, %L, 5800, ''Amazon'', ''B0PRICE001'', null)', :'u', :'old'),
  'the six-argument show still works');
select is((select row(price_cents, shipping_cents, shown_max_cents, first_shown_max_cents)::text from concierge.list_buy_checks where id = :'old'),
  '(,,5800,5800)', 'and leaves the price and shipping empty, keeping the first never more than');
select is(concierge.use_list_buy_check(:'u', :'item', :'old'), 5800, 'and Buy now uses that check as before');

-- ─── reshow_list_buy_check ─────────────────────────────────────────────────────
select lives_ok(tests.lbp_reshow(:'u', :'k', 'list', :'item', 6100), 'a shown, unused list check is re-shown');
select is((select shown_max_cents from concierge.list_buy_checks where id = :'k'), 6100, 'with the new never more than');
select is((select row(price_cents, shipping_cents, used_at is null, first_shown_max_cents)::text from concierge.list_buy_checks where id = :'k'),
  '(5000,0,t,5800)', 'and nothing else changes, the first never more than kept');
select lives_ok(format('select concierge.show_list_buy_check(%L, %L, 5800, ''Amazon'', ''B0PRICE001'', null, 5000, 0)', :'u', :'k'),
  'showing the first figures again after a re-show is fine');
select is((select shown_max_cents from concierge.list_buy_checks where id = :'k'), 6100, 'and keeps the re-shown never more than');

-- A re-show stays within list_buy_reshow_max_increase_pct (15) of the FIRST never more than
-- shown (5800 → at most 6670), however many re-shows came before.
select is(concierge.setting_int('list_buy_reshow_max_increase_pct'), 15, 'list_buy_reshow_max_increase_pct is seeded at 15');
select lives_ok(tests.lbp_reshow(:'u', :'k', 'list', :'item', 6670), 'a re-show at the bound is fine');
select throws_ok(tests.lbp_reshow(:'u', :'k', 'list', :'item', 6671),
  'P0001', 'reshow_list_buy_check: too_high', 'a cent above the bound is refused');
select throws_ok(tests.lbp_reshow(:'u', :'k', 'list', :'item', 7670),
  'P0001', 'reshow_list_buy_check: too_high', 'the bound is from the first never more than, not the last re-show');
select is((select shown_max_cents from concierge.list_buy_checks where id = :'k'), 6670, 'a refused re-show changes nothing');
select lives_ok(tests.lbp_reshow(:'u', :'k', 'list', :'item', 5000), 'a lower one is fine');
select lives_ok(tests.lbp_reshow(:'u', :'k', 'list', :'item', 6670), 'and doesn''t move the bound: back up to 6670 is fine');
select lives_ok(tests.lbp_reshow(:'u', :'k', 'list', :'item', 6100), 're-shown back for the checks below');
delete from concierge.app_settings where key = 'list_buy_reshow_max_increase_pct' returning value::text as pct_value, description as pct_desc \gset
select throws_ok(tests.lbp_reshow(:'u', :'k', 'list', :'item', 6200),
  '22023', 'list_buy_check_minutes or list_buy_reshow_max_increase_pct is missing', 'a missing setting raises');
insert into concierge.app_settings (key, value, description) values ('list_buy_reshow_max_increase_pct', :'pct_value'::jsonb, :'pct_desc');

-- A direct check (a saved gift), matched by source and source_id.
select gen_random_uuid() as saved \gset
select (concierge.take_direct_buy_check(:'u', 'saved', :'saved') ->> 'check_id') as d \gset
select concierge.show_list_buy_check(:'u', :'d', 5800, 'Amazon', 'B0PRICE009', null, 5000, 0);
select lives_ok(tests.lbp_reshow(:'u', :'d', 'saved', :'saved', 6100), 'a direct check is re-shown with its source');
select is((select shown_max_cents from concierge.list_buy_checks where id = :'d'), 6100, 'with the new never more than');
select throws_ok(tests.lbp_reshow(:'u', :'d', 'idea', :'saved', 6200),
  'P0001', 'reshow_list_buy_check: check', 'a direct check sent as another source is refused');
select throws_ok(tests.lbp_reshow(:'u', :'d', 'list', :'saved', 6200),
  'P0001', 'reshow_list_buy_check: check', 'a direct check sent as a list one is refused');

-- Refusals; each leaves the check's never more than as it was.
select throws_ok(tests.lbp_reshow(:'other', :'k', 'list', :'item', 6200),
  'P0001', 'reshow_list_buy_check: check', 'another buyer''s check is refused');
select throws_ok(tests.lbp_reshow(:'u', :'k', 'list', :'item2', 6200),
  'P0001', 'reshow_list_buy_check: check', 'another gift''s id is refused');
select throws_ok(tests.lbp_reshow(:'u', :'k', 'saved', :'item', 6200),
  'P0001', 'reshow_list_buy_check: check', 'a list check sent as a saved gift is refused');
select throws_ok(tests.lbp_reshow(:'u', :'k', 'list', :'item', 0),
  'P0001', 'reshow_list_buy_check: check', 'a never more than of 0 is refused');
select throws_ok(tests.lbp_reshow(:'u', (concierge.take_list_buy_check(:'u', :'item') ->> 'check_id')::uuid, 'list', :'item', 6200),
  'P0001', 'reshow_list_buy_check: check', 'a check never shown is refused');
select (concierge.take_list_buy_check(:'u', :'item') ->> 'check_id') as noprice \gset
select concierge.show_list_buy_check(:'u', :'noprice', 5800, 'Amazon', 'B0PRICE001', null);
select throws_ok(tests.lbp_reshow(:'u', :'noprice', 'list', :'item', 6200),
  'P0001', 'reshow_list_buy_check: check', 'a check shown without a price is refused');
select tests.lbp_shown(:'u', :'item') as stale \gset
update concierge.list_buy_checks
   set created_at = now() - make_interval(mins => concierge.setting_int('list_buy_check_minutes') + 1)
 where id = :'stale';
select throws_ok(tests.lbp_reshow(:'u', :'stale', 'list', :'item', 6200),
  'P0001', 'reshow_list_buy_check: check', 'a check older than list_buy_check_minutes is refused');
select is((select shown_max_cents from concierge.list_buy_checks where id = :'k'), 6100,
  'no refusal changed the never more than');

-- Used by Buy now, then bought: the cap can't be re-saved after the purchase.
select (concierge.take_list_buy_check(:'u', :'item') ->> 'check_id') as bought \gset
select concierge.show_list_buy_check(:'u', :'bought', 9000, 'Amazon', 'B0PRICE001', null, 5000, 0);
select concierge.use_list_buy_check(:'u', :'item', :'bought');
select throws_ok(tests.lbp_reshow(:'u', :'bought', 'list', :'item', 6200),
  'P0001', 'reshow_list_buy_check: check', 'a used check is refused');
select lives_ok(format(
  'select concierge.buy_list_gift(%L, %L, %L, %L, %L, %L, %L, %L, now())', :'u', :'person', :'occasion', :'item', :'bought',
  (select jsonb_build_object('occasion_year', extract(year from d)::int, 'occasion_date', d,
                             'ship_by_deadline', d - 9, 'start_date', (now() at time zone 'utc')::date, 'late', true)
     from (select (now() at time zone 'utc')::date + 40 as d) x),
  jsonb_build_object('title', 'Fuzzy socks', 'retailer', 'Amazon', 'product_url', 'https://www.amazon.com/dp/B0PRICE001',
                     'retailer_product_id', 'B0PRICE001', 'price_cents', 5000, 'est_shipping_cents', 0,
                     'est_tax_cents', 400, 'est_total_cents', 5400, 'goods_cents', 5400, 'handling_days_max', 0,
                     'delivery_days_min', 7, 'delivery_days_max', 7, 'over_budget', false),
  jsonb_build_object('max_price_cents', 5500, 'ship_to', 'recipient', 'address_source', 'own',
                     'address', jsonb_build_object('recipient_first_name', 'Jen', 'recipient_last_name', 'Allen',
                                                   'address_line1', '12 Oak St', 'city', 'Dayton', 'state', 'OH',
                                                   'zip', '45402', 'country', 'US'),
                     'margin_cents', 100, 'zinc_fee_cents', 100, 'card_fee_bps', 290, 'card_fee_fixed_cents', 30)),
  'the gift is bought on that check');
select throws_ok(tests.lbp_reshow(:'u', :'bought', 'list', :'item', 9900),
  'P0001', 'reshow_list_buy_check: check', 'after the purchase its never more than can''t be re-saved');

select * from finish();
rollback;
