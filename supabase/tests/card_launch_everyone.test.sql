-- Launch step 2 (planning 66): everyone moves to paying by card, and new accounts start on
-- card, except an account still on the wallet path: connected to Zinc, or with a wallet order
-- held, placing, unconfirmed, placed or shipped, or failed and unresolved. Those keep the
-- wallet. The switch is concierge.switch_everyone_to_card, which the launch migration calls
-- once; here it is called against made-up accounts.
begin;
\ir _helpers.psql
select plan(19);

create function tests.le_account(p_email text, p_connected boolean default false)
returns uuid language plpgsql as $$
declare v uuid := tests.create_user(p_email);
begin
  insert into concierge.accounts (user_id, funding_mode, paid_features, buyer_phone, zinc_connected_at)
  values (v, 'zinc_wallet', true, '5555550100', case when p_connected then now() end);
  return v;
end $$;

-- A wallet order of the given status on a fresh round for the user.
create function tests.le_order(p_user uuid, p_status text, p_resolved boolean default false)
returns void language plpgsql as $$
declare v_person uuid; v_occasion uuid; v_round uuid; v_idea uuid;
begin
  insert into public.people (user_id, name, relationship) values (p_user, 'P', 'friend') returning id into v_person;
  insert into concierge.occasions (user_id, person_id, kind) values (p_user, v_person, 'christmas') returning id into v_occasion;
  insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline,
                                     budget_cents, status, next_action_at)
  values (p_user, v_person, v_occasion, 2030, current_date + 37, current_date + 30, 5000, 'ordered', now())
  returning id into v_round;
  insert into concierge.gift_ideas (user_id, round_id, title, price_cents, est_total_cents, rank, status)
  values (p_user, v_round, 'Loaf pan', 2000, 2100, 1, 'selected') returning id into v_idea;
  insert into concierge.orders (user_id, round_id, idea_id, funding_mode, max_price_cents, fee_cents, status, hold_reason,
                                failure_type, resolved, ship_to, ship_city, ship_state)
  values (p_user, v_round, v_idea, 'zinc_wallet', 2100, 100, p_status,
          case when p_status = 'held' then 'retry' end,
          case when p_status = 'failed' then 'failed' end, p_resolved, 'recipient', 'Dayton', 'OH');
end $$;

create function tests.le_mode(p_user uuid)
returns text language sql as $$ select funding_mode from concierge.accounts where user_id = p_user; $$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

-- Ready: never connected, or disconnected with every wallet gift delivered or dealt with.
select tests.le_account('fresh@example.com') as fresh \gset
select tests.le_account('delivered@example.com') as dl \gset
select tests.le_order(:'dl', 'delivered');
select tests.le_account('resolved@example.com') as rs \gset
select tests.le_order(:'rs', 'failed', true);

-- Each thing that keeps an account on the wallet.
select tests.le_account('connected@example.com', true) as c \gset
select tests.le_account('held@example.com') as h \gset
select tests.le_order(:'h', 'held');
select tests.le_account('placing@example.com') as p \gset
select tests.le_order(:'p', 'placing');
select tests.le_account('unconfirmed@example.com') as uc \gset
select tests.le_order(:'uc', 'unconfirmed');
select tests.le_account('placed@example.com') as pl \gset
select tests.le_order(:'pl', 'placed');
select tests.le_account('shipped@example.com') as sh \gset
select tests.le_order(:'sh', 'shipped');
select tests.le_account('failed@example.com') as f \gset
select tests.le_order(:'f', 'failed');

select ok((concierge.switch_everyone_to_card() ->> 'switched')::int >= 3, 'it reports how many accounts it switched');

select is(tests.le_mode(:'fresh'), 'connect', 'an account with no wallet gift pays by card');
select is(tests.le_mode(:'dl'), 'connect', 'an account whose wallet gift was delivered pays by card');
select is(tests.le_mode(:'rs'), 'connect', 'a wallet failure already dealt with doesn''t block it');

select is(tests.le_mode(:'c'), 'zinc_wallet', 'still connected to Zinc: stays on the wallet');
select is(tests.le_mode(:'h'), 'zinc_wallet', 'a held wallet gift: stays on the wallet');
select is(tests.le_mode(:'p'), 'zinc_wallet', 'a wallet gift being placed: stays on the wallet');
select is(tests.le_mode(:'uc'), 'zinc_wallet', 'an unconfirmed wallet gift: stays on the wallet');
select is(tests.le_mode(:'pl'), 'zinc_wallet', 'a placed wallet gift not yet delivered: stays on the wallet');
select is(tests.le_mode(:'sh'), 'zinc_wallet', 'a shipped wallet gift: stays on the wallet');
select is(tests.le_mode(:'f'), 'zinc_wallet', 'an unresolved wallet failure: stays on the wallet');

-- Running it again once the gift is delivered picks up the account it skipped.
update concierge.orders set status = 'delivered' where user_id = :'sh';
select is((concierge.switch_everyone_to_card() ->> 'switched')::int, 1, 'a rerun switches only the account that became ready');
select is(tests.le_mode(:'sh'), 'connect', 'and that account now pays by card');
select is(tests.le_mode(:'h'), 'zinc_wallet', 'while the held one still waits');

-- New accounts start on card.
select is((select column_default from information_schema.columns
            where table_schema = 'concierge' and table_name = 'accounts' and column_name = 'funding_mode'),
          '''connect''::text', 'new accounts start on card');
select tests.create_user('newcomer@example.com') as n \gset
insert into concierge.accounts (user_id) values (:'n');
select is(tests.le_mode(:'n'), 'connect', 'so a brand-new account pays by card');

-- Step 1's single-account switch still works and says why it doesn't.
select is(concierge.switch_account_to_card('held@example.com'), 'wallet_order_open', 'the one-account switch still refuses an open wallet gift');

select tests.act_as(:'fresh');
select throws_ok($$select concierge.switch_everyone_to_card()$$, '42501', null, 'a signed-in user can''t call it');
select throws_ok($$select concierge.switch_user_to_card(auth.uid())$$, '42501', null, 'nor the one-user switch');
select tests.reset_role();

select * from finish();
rollback;
