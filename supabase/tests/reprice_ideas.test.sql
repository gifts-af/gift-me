-- reprice_person_ideas: a person's open ideas re-priced at a rate, in one update. Only
-- `proposed` ideas move (on Gift ideas, or in an open round); a round idea's over_budget is
-- re-judged on the buyer's whole charge, a Gift ideas idea keeps its flag. It reads no address.
begin;
\ir _helpers.psql
-- Card payments on, at the launch fees the fixtures' card orders were approved with.
update concierge.app_settings set value = '1' where key = 'connect_enabled';
update concierge.app_settings s set value = v.value::jsonb
  from (values ('fee_part_ai_cents', '25'), ('fee_part_running_cents', '20'), ('zinc_fee_cents', '100'),
               ('card_fee_bps', '290'), ('card_fee_fixed_cents', '30')) v(key, value)
 where s.key = v.key;
select plan(27);

-- Fees as seeded, so a card charge is known: margin 45, Zinc 100, card 2.9% + 30.
update concierge.app_settings set value = '25' where key = 'fee_part_ai_cents';
update concierge.app_settings set value = '20' where key = 'fee_part_running_cents';
update concierge.app_settings set value = '100' where key = 'zinc_fee_cents';
update concierge.app_settings set value = '290' where key = 'card_fee_bps';
update concierge.app_settings set value = '30' where key = 'card_fee_fixed_cents';
update concierge.app_settings set value = '1' where key = 'tax_by_address_enabled';

select tests.create_user('reprice-card@example.com') as card \gset
select tests.create_user('reprice-wallet@example.com') as wallet \gset
select tests.create_user('reprice-bare@example.com') as bare \gset
select tests.create_user('reprice-other@example.com') as other \gset
insert into concierge.accounts (user_id, funding_mode) values (:'card', 'connect'), (:'wallet', 'zinc_wallet'), (:'other', 'connect');

create function tests.rp_person(p_user uuid)
returns uuid language sql as $$
  insert into public.people (user_id, name, relationship) values (p_user, 'P', 'friend') returning id;
$$;

create function tests.rp_round(p_user uuid, p_person uuid, p_budget integer, p_status concierge.round_status default 'awaiting_approval')
returns uuid language plpgsql as $$
declare v_occasion uuid; v_round uuid;
begin
  -- One Christmas per person; each round is another year of it.
  select id into v_occasion from concierge.occasions where person_id = p_person and kind = 'christmas';
  if v_occasion is null then
    insert into concierge.occasions (user_id, person_id, kind) values (p_user, p_person, 'christmas') returning id into v_occasion;
  end if;
  insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline,
                                     budget_cents, status, next_action_at)
  values (p_user, p_person, v_occasion, 2030 + (select count(*) from concierge.gift_rounds where person_id = p_person)::integer,
          current_date + 37, current_date + 30, p_budget, p_status, now())
  returning id into v_round;
  return v_round;
end $$;

-- An idea at the flat 8% with Zinc's $1.00 fee in its total: tax 8% of price, goods = price + tax.
create function tests.rp_idea(p_user uuid, p_round uuid, p_person uuid, p_price integer,
                              p_status text default 'proposed', p_over boolean default false)
returns uuid language sql as $$
  insert into concierge.gift_ideas (user_id, round_id, person_id, title, price_cents, est_shipping_cents, est_tax_cents,
                                    goods_cents, est_total_cents, rank, source, status, over_budget)
  values (p_user, p_round, p_person, 'Gift', p_price, 0, (p_price * 8 + 50) / 100,
          p_price + (p_price * 8 + 50) / 100, p_price + (p_price * 8 + 50) / 100 + 100, 1, 'generated', p_status, p_over)
  returning id;
$$;

create function tests.rp_totals(p_idea uuid)
returns text language sql as $$
  select (est_tax_cents, goods_cents, est_total_cents, over_budget)::text from concierge.gift_ideas where id = p_idea;
$$;

-- ─── AC-8: proposed ideas move; selected and rejected don't ─────────────────
select tests.rp_person(:'card') as p \gset
select tests.rp_round(:'card', :'p', 100000) as r \gset
select tests.rp_idea(:'card', :'r', null, 5000) as in_round \gset
select tests.rp_idea(:'card', null, :'p', 5000) as on_gift_ideas \gset
select tests.rp_idea(:'card', :'r', null, 5000, 'selected') as selected \gset
select tests.rp_idea(:'card', :'r', null, 5000, 'rejected') as rejected \gset
insert into concierge.orders (user_id, round_id, idea_id, funding_mode, margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents, max_charge_cents, payment_method_id, max_price_cents, max_charge_cents, fee_cents, status, hold_reason, ship_to, ship_city, ship_state)
values (:'card', :'r', :'selected', 'connect', 45, 100, 290, 30, 99999, 'pm_test', 6000, null, 400, 'held', 'retry', 'recipient', 'Dayton', 'OH');
-- Another person of the same buyer, and another buyer's idea for a person of their own.
select tests.rp_person(:'card') as p2 \gset
select tests.rp_idea(:'card', null, :'p2', 5000) as other_person \gset
select tests.rp_person(:'other') as po \gset
select tests.rp_idea(:'other', null, :'po', 5000) as other_buyer \gset

select is(concierge.reprice_person_ideas(:'card', :'p', 1003), 2, 'AC-8: two proposed ideas re-priced');
-- California with the buffer: 10.03% of $50.00 = 502 (was 400), so all three totals move by 102.
select is(tests.rp_totals(:'in_round'), '(502,5502,5602,f)', 'AC-8: a round idea''s tax, goods and total move by the same difference');
select is(tests.rp_totals(:'on_gift_ideas'), '(502,5502,5602,f)', 'AC-8: a Gift ideas idea re-priced too');
select is(tests.rp_totals(:'selected'), '(400,5400,5500,f)', 'AC-8: a selected idea is never re-priced');
select is(tests.rp_totals(:'rejected'), '(400,5400,5500,f)', 'AC-8: a rejected idea is left as priced');
select is((select (max_price_cents, max_charge_cents)::text from concierge.orders where idea_id = :'selected'), '(6000,)',
  'AC-8: the order''s caps are unchanged');
select is(tests.rp_totals(:'other_person'), '(400,5400,5500,f)', 'another person''s idea is unchanged');
select is(tests.rp_totals(:'other_buyer'), '(400,5400,5500,f)', 'another buyer''s idea is unchanged');
select is(concierge.reprice_person_ideas(:'card', :'p', 1003), 0, 'at the same rate again, nothing to change');

-- A round idea that carries the person on the idea too is still matched once.
select tests.rp_idea(:'card', :'r', :'p', 5000) as both \gset
select is(concierge.reprice_person_ideas(:'card', :'p', 1003), 1, 'an idea with the person on it and on its round is re-priced once');

-- Shipping is not taxed, and the fee already in the total is kept.
update concierge.gift_ideas set est_shipping_cents = 499, goods_cents = 6001, est_total_cents = 6114 where id = :'both';
select concierge.reprice_person_ideas(:'card', :'p', 800);
select is(tests.rp_totals(:'both'), '(400,5899,6012,f)', 'shipping stays untaxed and the 113 fee in the total is kept');

-- ─── Which rounds ───────────────────────────────────────────────────────────
select tests.rp_round(:'card', :'p', null, 'delivered') as done_round \gset
select tests.rp_idea(:'card', :'done_round', null, 5000) as in_done \gset
select tests.rp_round(:'card', :'p', null, 'needs_attention') as attn_round \gset
select tests.rp_idea(:'card', :'attn_round', null, 5000) as in_attn \gset
select concierge.reprice_person_ideas(:'card', :'p', 1003);
select is(tests.rp_totals(:'in_done'), '(400,5400,5500,f)', 'an idea in a finished round is left alone');
select is(tests.rp_totals(:'in_attn'), '(502,5502,5602,f)', 'an idea in a needs_attention round is re-priced');

-- ─── AC-10: over_budget re-judged on the buyer's whole charge ───────────────
-- Card: a $90.00 idea, budget $102.00. At 10.03%: tax 903, goods 9903, total 10003, charge 10379 > 10200.
select tests.rp_person(:'card') as pc \gset
select tests.rp_round(:'card', :'pc', 10200) as rc \gset
select tests.rp_idea(:'card', :'rc', null, 9000) as card_idea \gset
select tests.rp_idea(:'card', null, :'pc', 1000, 'proposed', true) as gift_flag \gset
select concierge.reprice_person_ideas(:'card', :'pc', 1003);
select is(tests.rp_totals(:'card_idea'), '(903,9903,10003,t)', 'AC-10: card buyer, the whole charge (10379) is past the $102.00 budget');
select is(tests.rp_totals(:'gift_flag'), '(100,1100,1200,t)', 'a Gift ideas idea keeps its over_budget flag');

-- Wallet: the new total itself (10003) is within the $102.00 budget, so a stale flag clears.
select tests.rp_person(:'wallet') as pw \gset
select tests.rp_round(:'wallet', :'pw', 10200) as rw \gset
select tests.rp_idea(:'wallet', :'rw', null, 9000, 'proposed', true) as wallet_idea \gset
select concierge.reprice_person_ideas(:'wallet', :'pw', 1003);
select is(tests.rp_totals(:'wallet_idea'), '(903,9903,10003,f)', 'AC-10: a wallet buyer''s round idea is judged on its new total');

-- No accounts row: a card buyer, as readPayer reads it.
select tests.rp_person(:'bare') as pb \gset
select tests.rp_round(:'bare', :'pb', 10200) as rb \gset
select tests.rp_idea(:'bare', :'rb', null, 9000) as bare_idea \gset
select concierge.reprice_person_ideas(:'bare', :'pb', 1003);
select is(tests.rp_totals(:'bare_idea'), '(903,9903,10003,t)', 'no accounts row is judged as a card buyer');

-- No budget: never over.
select tests.rp_round(:'card', :'pc', null) as rn \gset
select tests.rp_idea(:'card', :'rn', null, 9000, 'proposed', true) as nobudget \gset
select concierge.reprice_person_ideas(:'card', :'pc', 1003);
select is(tests.rp_totals(:'nobudget'), '(903,9903,10003,f)', 'a round with no budget is never over');

-- Going down clears it again.
select concierge.reprice_person_ideas(:'card', :'pc', 0);
select is(tests.rp_totals(:'card_idea'), '(0,9000,9100,f)', 'a lower rate brings the card charge back within budget');

-- ─── AC-14: switched off, or a rate out of range ────────────────────────────
update concierge.app_settings set value = '0' where key = 'tax_by_address_enabled';
select is(concierge.reprice_person_ideas(:'card', :'pc', 1003), 0, 'AC-14: switched off, nothing is re-priced');
select is(tests.rp_totals(:'card_idea'), '(0,9000,9100,f)', 'AC-14: switched off, the idea is unchanged');
update concierge.app_settings set value = '1' where key = 'tax_by_address_enabled';
select is(concierge.reprice_person_ideas(:'card', :'pc', null), 0, 'a null rate changes nothing');
select is(concierge.reprice_person_ideas(:'card', :'pc', 2001), 0, 'a rate above 2000 changes nothing');
select is(concierge.reprice_person_ideas(:'card', :'pc', -1), 0, 'a negative rate changes nothing');

-- ─── T23: a missing setting raises ──────────────────────────────────────────
delete from concierge.app_settings where key = 'card_fee_bps';
select throws_ok(format('select concierge.reprice_person_ideas(%L, %L, 900)', :'card', :'pc'), 'P0001',
  'reprice_person_ideas: missing setting', 'a missing fee setting raises');

-- ─── Grants: server only ────────────────────────────────────────────────────
select ok(not has_function_privilege('authenticated', 'concierge.reprice_person_ideas(uuid, uuid, integer)', 'execute'),
  'a signed-in user can''t call it');
select ok(has_function_privilege('service_role', 'concierge.reprice_person_ideas(uuid, uuid, integer)', 'execute'),
  'the server can');

select * from finish();
rollback;
