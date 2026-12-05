-- A card order keeps the AI and hosting parts of the fee it was charged with, so a later change to
-- the settings doesn't change what its receipt says. Unknown parts stay null, never guessed.
begin;
\ir _helpers.psql
select plan(10);

update concierge.app_settings set value = '65' where key = 'fee_part_ai_cents';
update concierge.app_settings set value = '35' where key = 'fee_part_running_cents';
update concierge.app_settings set value = '1' where key in ('zinc_ordering_enabled', 'connect_enabled');

select tests.create_user('fee-parts@example.com') as u \gset
insert into concierge.accounts (user_id, paid_features, buyer_phone, funding_mode, stripe_customer_id, stripe_payment_method_id)
values (:'u', true, '5555550100', 'connect', 'cus_1', 'pm_1');

create function tests.fp_round(p_user uuid)
returns uuid language plpgsql as $$
declare v_person uuid; v_occasion uuid; v_round uuid;
begin
  insert into public.people (user_id, name, relationship) values (p_user, 'P', 'friend') returning id into v_person;
  insert into concierge.occasions (user_id, person_id, kind) values (p_user, v_person, 'christmas') returning id into v_occasion;
  insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline,
                                     budget_cents, status, next_action_at, locked_until)
  values (p_user, v_person, v_occasion, 2030, current_date + 37, current_date + 30, 5000, 'awaiting_approval', now(),
          now() + interval '10 minutes')
  returning id into v_round;
  insert into concierge.gift_ideas (user_id, round_id, title, price_cents, est_total_cents, goods_cents, rank, source, status)
  values (p_user, v_round, 'Mouse pad', 2000, 2359, 2259, 1, 'generated', 'proposed');
  return v_round;
end $$;

-- Approves the round's idea through approve_round, the real write path, with a 100-cent margin.
create function tests.fp_approve(p_round uuid)
returns concierge.orders language sql as $$
  select * from concierge.approve_round(p_round, (select user_id from concierge.gift_rounds where id = p_round),
    (select locked_until from concierge.gift_rounds where id = p_round),
    jsonb_build_array(jsonb_build_object(
      'idea_id', (select id from concierge.gift_ideas where round_id = p_round), 'max_price_cents', 2485, 'fee_cents', 100,
      'ship_to', 'recipient', 'address_source', 'own',
      'address', jsonb_build_object('recipient_first_name', 'Mary', 'recipient_last_name', 'Allen', 'address_line1', '12 Oak St',
                                    'city', 'Dayton', 'state', 'OH', 'zip', '45402', 'country', 'US'),
      'margin_cents', 100, 'zinc_fee_cents', 100, 'card_fee_bps', 290, 'card_fee_fixed_cents', 30)));
$$;

select tests.fp_round(:'u') as r \gset
select id as o from tests.fp_approve(:'r') \gset

select is((select fee_part_ai_cents from concierge.orders where id = :'o'), 65, 'approval keeps the AI part it was charged');
select is((select fee_part_running_cents from concierge.orders where id = :'o'), 35, 'approval keeps the hosting part it was charged');

-- The owner lowers the parts after the charge.
update concierge.app_settings set value = '25' where key = 'fee_part_ai_cents';
update concierge.app_settings set value = '20' where key = 'fee_part_running_cents';
update concierge.orders set status = 'placed', final_charge_cents = 2564 where id = :'o';

select is((select (fee_part_ai_cents, fee_part_running_cents)::text from concierge.orders where id = :'o'), '(65,35)',
  'a change to the settings after the charge leaves the order''s parts as charged');

-- A margin the settings don't add up to: the parts aren't known, so they aren't guessed.
select tests.fp_round(:'u') as r2 \gset
insert into concierge.orders (user_id, round_id, idea_id, funding_mode, max_price_cents, fee_cents, status, ship_to, ship_city, ship_state,
                              margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents, max_charge_cents, payment_method_id)
select :'u', :'r2', id, 'connect', 2485, 100, 'cancelled', 'recipient', 'Dayton', 'OH', 100, 100, 290, 30, 2700, 'pm_1'
  from concierge.gift_ideas where round_id = :'r2'
returning id as o2 \gset
select ok((select fee_part_ai_cents is null and fee_part_running_cents is null from concierge.orders where id = :'o2'),
  'a margin that isn''t today''s parts leaves the parts unknown');

-- A wallet order has no margin, so no parts.
select tests.fp_round(:'u') as r3 \gset
insert into concierge.orders (user_id, round_id, idea_id, funding_mode, margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents, max_charge_cents, payment_method_id, max_price_cents, fee_cents, status, ship_to, ship_city, ship_state)
select :'u', :'r3', id, 'connect', 45, 100, 290, 30, 99999, 'pm_test', 2485, 100, 'cancelled', 'recipient', 'Dayton', 'OH' from concierge.gift_ideas where round_id = :'r3'
returning id as o3 \gset
select ok((select fee_part_ai_cents is null from concierge.orders where id = :'o3'), 'a wallet order has no fee parts');

select throws_ok(format('update concierge.orders set fee_part_ai_cents = 70 where id = %L', :'o'), '23514', null,
  'the parts must add up to the margin');
select throws_ok(format('update concierge.orders set fee_part_running_cents = null where id = %L', :'o'), '23514', null,
  'both parts are known, or neither');

-- An order made again after a rejected address keeps its own parts, even when today's split differs
-- with the same total.
update concierge.app_settings set value = '50' where key in ('fee_part_ai_cents', 'fee_part_running_cents');
select tests.fp_round(:'u') as r4 \gset
select id as o4 from tests.fp_approve(:'r4') \gset
update concierge.app_settings set value = '30' where key = 'fee_part_ai_cents';
update concierge.app_settings set value = '70' where key = 'fee_part_running_cents';
select concierge.fail_order_row((select o from concierge.orders o where id = :'o4'), 'invalid_shipping_address');
select is((select (fee_part_ai_cents, fee_part_running_cents)::text from concierge.orders
            where round_id = :'r4' and status = 'held'), '(50,50)',
  'the order made again after a rejected address keeps the parts it was charged');

select tests.act_as(:'u');
select throws_ok('select fee_part_ai_cents from concierge.orders', '42501', null, 'a buyer can''t read the AI part');
select throws_ok('select fee_part_running_cents from concierge.orders', '42501', null, 'a buyer can''t read the hosting part');
select tests.reset_role();

select * from finish();
rollback;
