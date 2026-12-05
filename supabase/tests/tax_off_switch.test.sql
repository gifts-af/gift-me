-- The tax-by-address off switch (E7) works whatever the other tax settings hold, and every
-- re-price keeps the fee already in an idea's total as est_total_cents - goods_cents, the same
-- fee approve_round checks re-priced totals against.
begin;
\ir _helpers.psql
select plan(8);

create function tests.off_rate(p_state text)
returns text language sql as $$
  select rate_bps || ' ' || source from concierge.tax_rate_bps('00000000-0000-0000-0000-000000000000', p_state, '73301', null);
$$;

-- ─── Off: flat, even with the tolerance and buffer missing or bad ──────────

update concierge.app_settings set value = '0' where key = 'tax_by_address_enabled';
update concierge.app_settings set value = '8' where key = 'idea_tax_estimate_pct';
delete from concierge.app_settings where key = 'tax_estimate_buffer_bps';
select is(tests.off_rate('TX'), '800 flat', 'off: a missing buffer setting still answers the flat rate');
insert into concierge.app_settings (key, value) values ('tax_estimate_buffer_bps', '-5');
select is(tests.off_rate('TX'), '800 flat', 'off: a negative buffer still answers the flat rate');
delete from concierge.app_settings where key = 'tax_learned_tolerance_bps';
select is(tests.off_rate('TX'), '800 flat', 'off: a missing tolerance still answers the flat rate');

-- On again, the same bad settings raise as before (T23).
update concierge.app_settings set value = '1' where key = 'tax_by_address_enabled';
select throws_ok($q$select tests.off_rate('TX')$q$, 'P0001', 'tax_rate_bps: missing setting', 'on: a missing tolerance raises');
insert into concierge.app_settings (key, value) values ('tax_learned_tolerance_bps', '300');
select throws_ok($q$select tests.off_rate('TX')$q$, 'P0001', 'tax_rate_bps: bad setting', 'on: a negative buffer raises');
update concierge.app_settings set value = '100' where key = 'tax_estimate_buffer_bps';
select is(tests.off_rate('TX'), '920 state', 'on with good settings: the state rate plus the buffer');

-- ─── The fee in the total is est_total_cents - goods_cents ─────────────────

select tests.create_user('fee-card@example.com') as card \gset
insert into concierge.accounts (user_id, funding_mode) values (:'card', 'connect');
insert into public.people (user_id, name, relationship) values (:'card', 'P', 'friend') returning id as person \gset
-- goods (5450) isn't price + shipping + tax (5400): the fee in the total is 5600 - 5450 = 150.
insert into concierge.gift_ideas (user_id, person_id, title, price_cents, est_shipping_cents, est_tax_cents,
                                  goods_cents, est_total_cents, rank, source, status)
values (:'card', :'person', 'Gift', 5000, 0, 400, 5450, 5600, 1, 'generated', 'proposed')
returning id as idea \gset

select is(concierge.reprice_person_ideas(:'card', :'person', 1003), 1, 'the idea is re-priced');
select is(
  (select (est_tax_cents, goods_cents, est_total_cents)::text from concierge.gift_ideas where id = :'idea'),
  '(502,5502,5652)',
  'goods = price + shipping + tax, and the total keeps the fee est_total_cents - goods_cents (150)'
);

select * from finish();
rollback;
