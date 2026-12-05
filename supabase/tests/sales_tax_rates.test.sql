-- Tax estimated from the address: the state rate table, the tax arithmetic and the rate
-- picked for an address (learned from the buyer's last order to that ZIP, else the state's
-- rate plus the safety buffer, else the flat setting). T23: every number is a setting or a row.
begin;
\ir _helpers.psql
-- Card payments on, at the launch fees the fixtures' card orders were approved with.
update concierge.app_settings set value = '1' where key = 'connect_enabled';
update concierge.app_settings s set value = v.value::jsonb
  from (values ('fee_part_ai_cents', '25'), ('fee_part_running_cents', '20'), ('zinc_fee_cents', '100'),
               ('card_fee_bps', '290'), ('card_fee_fixed_cents', '30')) v(key, value)
 where s.key = v.key;
select plan(59);

select tests.create_user('tax-a@example.com') as a \gset
select tests.create_user('tax-b@example.com') as b \gset
select tests.create_user('tax-owner-o@example.com') as o \gset
select tests.create_user('tax-owner-p@example.com') as p \gset

-- A round for a buyer, to hang orders on.
create function tests.tx_round(p_user uuid)
returns uuid language plpgsql as $$
declare v_person uuid; v_occasion uuid; v_round uuid;
begin
  insert into public.people (user_id, name, relationship) values (p_user, 'P', 'friend') returning id into v_person;
  insert into concierge.occasions (user_id, person_id, kind) values (p_user, v_person, 'christmas') returning id into v_occasion;
  insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline,
                                     budget_cents, status, next_action_at)
  values (p_user, v_person, v_occasion, 2030, current_date + 37, current_date + 30, 5000, 'ordered', now())
  returning id into v_round;
  return v_round;
end $$;

-- An order with its address snapshot. Each gets its own idea, so any status is allowed.
create function tests.tx_order(p_round uuid, p_status text, p_tax integer, p_subtotal integer, p_state text, p_zip text,
                               p_at timestamptz, p_source text default 'own', p_owner uuid default null)
returns uuid language plpgsql as $$
declare v_user uuid; v_idea uuid; v_order uuid;
begin
  select user_id into v_user from concierge.gift_rounds where id = p_round;
  insert into concierge.gift_ideas (user_id, round_id, title, price_cents, est_total_cents, rank, source, status)
  values (v_user, p_round, 'Mug', 4000, 4500, 1, 'generated', 'selected') returning id into v_idea;
  insert into concierge.orders (user_id, round_id, idea_id, funding_mode, margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents, max_charge_cents, payment_method_id, max_price_cents, fee_cents, status,
                                subtotal_cents, tax_cents, ship_to, ship_city, ship_state, address_source, address_owner_id, created_at)
  values (v_user, p_round, v_idea, 'connect', 45, 100, 290, 30, 99999, 'pm_test', 4500, 100, p_status, p_subtotal, p_tax,
          'recipient', 'Austin', p_state, p_source, p_owner, p_at)
  returning id into v_order;
  insert into concierge.order_addresses (order_id, user_id, recipient_first_name, recipient_last_name, address_line1, city, state, zip, country)
  values (v_order, v_user, 'Mary', 'Allen', '12 Oak St', 'Austin', p_state, p_zip, 'US');
  return v_order;
end $$;

-- The rate for an address, as "bps source".
create function tests.tx_rate(p_user uuid, p_state text, p_zip text, p_owner uuid default null)
returns text language plpgsql as $$
begin
  return (select r.rate_bps || ' ' || r.source from concierge.tax_rate_bps(p_user, p_state, p_zip, p_owner) r);
end $$;

-- ─── The table and its seed ─────────────────────────────────────────────────

select is((select count(*)::integer from concierge.sales_tax_rates), 51, 'AC-18: 51 rows, the states and DC');
select results_eq(
  'select state_code, combined_rate_bps from concierge.sales_tax_rates order by state_code',
  $$values ('AK', 182), ('AL', 946), ('AR', 948), ('AZ', 854), ('CA', 903), ('CO', 789), ('CT', 635), ('DC', 600),
           ('DE', 0), ('FL', 698), ('GA', 756), ('HI', 450), ('IA', 694), ('ID', 603), ('IL', 898), ('IN', 700),
           ('KS', 871), ('KY', 600), ('LA', 1013), ('MA', 625), ('MD', 600), ('ME', 550), ('MI', 600), ('MN', 814),
           ('MO', 844), ('MS', 706), ('MT', 0), ('NC', 710), ('ND', 709), ('NE', 698), ('NH', 0), ('NJ', 660),
           ('NM', 768), ('NV', 824), ('NY', 854), ('OH', 729), ('OK', 906), ('OR', 0), ('PA', 634), ('RI', 700),
           ('SC', 749), ('SD', 611), ('TN', 961), ('TX', 820), ('UT', 742), ('VA', 577), ('VT', 643), ('WA', 957),
           ('WI', 572), ('WV', 660), ('WY', 539)$$,
  'AC-18: every row matches the spec appendix (Tax Foundation, midyear 2026)'
);
select is(
  (select count(*)::integer from concierge.sales_tax_rates
   where source = 'Tax Foundation, midyear 2026' and effective_on = date '2026-07-01'),
  51, 'every row names its source and the date its rates took effect'
);
select throws_ok($q$insert into concierge.sales_tax_rates (state_code, combined_rate_bps, source, effective_on) values ('XX', 500, 's', current_date)$q$,
                 '23514', null, 'only the 51 state codes are allowed');
select throws_ok($q$update concierge.sales_tax_rates set combined_rate_bps = 2001 where state_code = 'TX'$q$,
                 '23514', null, 'a rate above 20% is refused');
select throws_ok($q$update concierge.sales_tax_rates set combined_rate_bps = -1 where state_code = 'TX'$q$,
                 '23514', null, 'a negative rate is refused');
select has_trigger('concierge', 'sales_tax_rates', 'set_updated_at', 'updated_at follows each change');

-- ─── Settings (T23) ─────────────────────────────────────────────────────────

select is(concierge.setting_int('tax_by_address_enabled'), 1, 'tax by address is on by default');
select is(concierge.setting_int('tax_learned_tolerance_bps'), 300, 'a learned rate must be within 3 points of the state rate');
select is(concierge.setting_int('tax_estimate_buffer_bps'), 100, 'the state rate carries a 1-point safety buffer');

-- ─── tax_cents: integer maths, halves up ────────────────────────────────────

select is(concierge.tax_cents(5000, 957), 479, 'AC-23: $50.00 at 9.57% is 479');
select is(concierge.tax_cents(5000, 920), 460, '$50.00 at Texas plus the buffer is 460');
select is(concierge.tax_cents(5, 1000), 1, 'a half cent rounds up');
select is(concierge.tax_cents(4, 1000), 0, 'under a half cent rounds down');
select is(concierge.tax_cents(5000, 0), 0, 'a 0 rate is no tax');
select is(concierge.tax_cents(2000000000, 2000), 400000000, 'a large price does not overflow');

-- ─── tax_rate_bps: flat and state ───────────────────────────────────────────

select is(tests.tx_rate(:'a', null, null), '800 flat', 'AC-3: no address is the flat setting');
select is(tests.tx_rate(:'a', 'ZZ', '12345'), '800 flat', 'a state not in the table is the flat setting');
select is(tests.tx_rate(:'a', 'TX', '73301'), '920 state', 'Texas with no order to the ZIP: 820 plus the 100 buffer');
select is(tests.tx_rate(:'a', 'tx', '73301'), '920 state', 'the state code is matched in any case');
select is(tests.tx_rate(:'a', 'WA', '98101'), '1057 state', 'AC-2: Washington 957 plus the buffer');
select is(tests.tx_rate(:'a', 'OR', '97201'), '0 state', 'AC-7: Oregon has no sales tax, so no buffer: 0 (owner, 2026-12-04)');
select is(tests.tx_rate(:'a', 'DE', '19901'), '0 state', 'Delaware, also 0, gets no buffer');
select is(tests.tx_rate(:'a', 'AK', '99501'), '282 state', 'Alaska (local taxes only, 182) keeps the buffer');
select is(tests.tx_rate(:'a', 'TX', null), '920 state', 'a state with no ZIP is the state rate');

update concierge.app_settings set value = '0' where key = 'tax_estimate_buffer_bps';
select is(tests.tx_rate(:'a', 'TX', '73301'), '820 state', 'buffer 0 gives the plain state rate');
select is(tests.tx_rate(:'a', null, null), '800 flat', 'the flat rate never carries the buffer (buffer 0)');
update concierge.app_settings set value = '250' where key = 'tax_estimate_buffer_bps';
select is(tests.tx_rate(:'a', 'TX', '73301'), '1070 state', 'the buffer is read from settings');
select is(tests.tx_rate(:'a', null, null), '800 flat', 'the flat rate never carries the buffer');
update concierge.app_settings set value = '100' where key = 'tax_estimate_buffer_bps';

update concierge.app_settings set value = '0' where key = 'tax_by_address_enabled';
select is(tests.tx_rate(:'a', 'TX', '73301'), '800 flat', 'AC-14: switched off, every address is flat');
update concierge.app_settings set value = '1' where key = 'tax_by_address_enabled';

update concierge.sales_tax_rates set combined_rate_bps = 850 where state_code = 'TX';
select is(tests.tx_rate(:'a', 'TX', '73301'), '950 state', 'AC-15: a changed row is used at once, with the buffer');
update concierge.sales_tax_rates set combined_rate_bps = 820 where state_code = 'TX';

-- ─── tax_rate_bps: learned from the buyer's own orders ──────────────────────

select tests.tx_round(:'a') as ra \gset
select tests.tx_round(:'b') as rb \gset

-- 78701: delivered, $3.10 on $40.00 (7.75%).
select tests.tx_order(:'ra', 'delivered', 310, 4000, 'TX', '78701', now() - interval '10 days');
select is(tests.tx_rate(:'a', 'TX', '78701'), '775 learned', 'AC-4, AC-23: 310 on 4000 is learned as 775, with no buffer');
select is(tests.tx_rate(:'a', 'TX', '78701-1234'), '775 learned', 'the 5-digit ZIP is what matches');
update concierge.app_settings set value = '0' where key = 'tax_estimate_buffer_bps';
select is(tests.tx_rate(:'a', 'TX', '78701'), '775 learned', 'the learned rate is the same whatever the buffer');
update concierge.app_settings set value = '100' where key = 'tax_estimate_buffer_bps';
select is(tests.tx_rate(:'a', 'TX', '78705'), '920 state', 'AC-5: a different ZIP in the same state is not learned from');
select is(tests.tx_rate(:'b', 'TX', '78701'), '920 state', 'AC-5: another buyer''s order is not learned from');
select is(tests.tx_rate(:'a', 'TX', '78701', :'o'), '920 state', 'AC-24: an own-address order teaches nothing for a shared address');

-- AC-6: two qualifying orders, the later wins; a later order that doesn't qualify doesn't count.
select tests.tx_order(:'ra', 'shipped', 330, 4000, 'TX', '78702', now() - interval '9 days');
select tests.tx_order(:'ra', 'placed', 310, 4000, 'TX', '78702', now() - interval '8 days');
select tests.tx_order(:'ra', 'failed', 400, 4000, 'TX', '78702', now() - interval '7 days');
select is(tests.tx_rate(:'a', 'TX', '78702'), '775 learned', 'AC-6: the later of two qualifying orders is used');

-- AC-5: out of the 3-point band, the state rate (with the buffer) is used.
select tests.tx_order(:'ra', 'delivered', 0, 4000, 'TX', '78703', now() - interval '6 days');
select is(tests.tx_rate(:'a', 'TX', '78703'), '920 state', 'AC-5: tax $0 (0 bps) is outside the band');
select tests.tx_order(:'ra', 'delivered', 480, 4000, 'TX', '78704', now() - interval '6 days');
select is(tests.tx_rate(:'a', 'TX', '78704'), '920 state', 'AC-5: 1200 bps is outside the band');
-- The band is measured from the table's rate, before the buffer: 530 is 2.90 points under 820.
select tests.tx_order(:'ra', 'delivered', 212, 4000, 'TX', '78706', now() - interval '6 days');
select is(tests.tx_rate(:'a', 'TX', '78706'), '530 learned', 'the band is measured from the table rate, not the buffered one');

-- AC-5: orders that never teach a rate.
select tests.tx_order(:'ra', 'failed', 310, 4000, 'TX', '75001', now() - interval '5 days');
select tests.tx_order(:'ra', 'cancelled', 310, 4000, 'TX', '75002', now() - interval '5 days');
select tests.tx_order(:'ra', 'refunded', 310, 4000, 'TX', '75003', now() - interval '5 days');
select tests.tx_order(:'ra', 'delivered', null, 4000, 'TX', '75004', now() - interval '5 days');
select tests.tx_order(:'ra', 'delivered', 310, null, 'TX', '75005', now() - interval '5 days');
select tests.tx_order(:'ra', 'delivered', 0, 0, 'TX', '75006', now() - interval '5 days');
select tests.tx_order(:'ra', 'placing', 310, 4000, 'TX', '75007', now() - interval '5 days');
select is(
  array(select tests.tx_rate(:'a', 'TX', z) from unnest(array['75001', '75002', '75003', '75004', '75005', '75006', '75007']) z),
  array['920 state', '920 state', '920 state', '920 state', '920 state', '920 state', '920 state'],
  'AC-5: failed, cancelled, refunded, no tax, no subtotal, a 0 subtotal and an unplaced order are ignored'
);

-- An older order with no address_source (before T88) counts as not shared.
select tests.tx_order(:'ra', 'delivered', 310, 4000, 'TX', '77001', now() - interval '5 days', null);
select is(tests.tx_rate(:'a', 'TX', '77001'), '775 learned', 'an order with no address source teaches the buyer''s own entries');

-- ─── AC-24: a shared address teaches only itself ────────────────────────────

select tests.tx_order(:'rb', 'delivered', 310, 4000, 'TX', '78701', now() - interval '4 days', 'shared', :'o');
select is(
  array(select tests.tx_rate(:'b', 'TX', z) from unnest(array['78701', '78702', '78704']) z),
  array['920 state', '920 state', '920 state'],
  'AC-24: typed 78701 and nearby ZIPs price at the state rate, never the shared order''s'
);
select is(tests.tx_rate(:'b', 'TX', '78701', :'o'), '775 learned', 'AC-24: the same owner''s shared address learns its own rate');
select is(tests.tx_rate(:'b', 'TX', '78701', :'p'), '920 state', 'AC-24: another owner''s shared address in the same ZIP does not');

-- ─── Missing or bad settings raise (T23) ────────────────────────────────────

delete from concierge.app_settings where key = 'tax_estimate_buffer_bps';
select throws_ok($q$select tests.tx_rate('00000000-0000-0000-0000-000000000000', 'TX', '73301')$q$,
                 'P0001', 'tax_rate_bps: missing setting', 'a missing buffer setting raises');
insert into concierge.app_settings (key, value) values ('tax_estimate_buffer_bps', '-5');
select throws_ok($q$select tests.tx_rate('00000000-0000-0000-0000-000000000000', 'TX', '73301')$q$,
                 'P0001', 'tax_rate_bps: bad setting', 'a negative buffer raises');
update concierge.app_settings set value = '100' where key = 'tax_estimate_buffer_bps';
delete from concierge.app_settings where key = 'tax_learned_tolerance_bps';
select throws_ok($q$select tests.tx_rate('00000000-0000-0000-0000-000000000000', 'TX', '73301')$q$,
                 'P0001', 'tax_rate_bps: missing setting', 'a missing tolerance setting raises');
insert into concierge.app_settings (key, value) values ('tax_learned_tolerance_bps', '300');

-- ─── AC-16: only the server reads the table or calls the function ───────────

select tests.act_as(:'a');
select throws_ok('select * from concierge.sales_tax_rates', '42501', null, 'AC-16: a signed-in user cannot read the rates');
select throws_ok($q$update concierge.sales_tax_rates set combined_rate_bps = 0$q$, '42501', null, 'a signed-in user cannot change a rate');
select throws_ok($q$insert into concierge.sales_tax_rates (state_code, combined_rate_bps, source, effective_on) values ('PR', 0, 's', current_date)$q$,
                 '42501', null, 'a signed-in user cannot add a rate');
select throws_ok($q$select * from concierge.tax_rate_bps(auth.uid(), 'TX', '78701', null)$q$, '42501', null,
                 'AC-16: a signed-in user cannot call tax_rate_bps');
select throws_ok('select concierge.tax_cents(5000, 820)', '42501', null, 'a signed-in user cannot call tax_cents');

select tests.act_as_anon();
select throws_ok('select * from concierge.sales_tax_rates', '42501', null, 'anon cannot read the rates');
select throws_ok($q$delete from concierge.sales_tax_rates$q$, '42501', null, 'anon cannot delete a rate');
select throws_ok($q$select * from concierge.tax_rate_bps(null, 'TX', '78701', null)$q$, '42501', null, 'anon cannot call tax_rate_bps');

select tests.act_as_server();
select is((select combined_rate_bps from concierge.sales_tax_rates where state_code = 'TX'), 820, 'the server reads the rates');
select is((select rate_bps || ' ' || source from concierge.tax_rate_bps(:'a', 'TX', '78701', null)), '775 learned',
          'the server calls tax_rate_bps');

select * from finish();
rollback;
