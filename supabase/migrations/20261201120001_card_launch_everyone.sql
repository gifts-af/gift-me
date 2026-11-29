-- Card payments, launch step 2 (planning 66): every account moves to paying by card, Jim's
-- included, and new accounts start on card. An account still on the wallet path stays on the
-- wallet: connected to Zinc, or with a wallet order held, placing, unconfirmed, placed or
-- shipped, or failed and unresolved. The rule is step 1's (switch_account_to_card), moved into
-- switch_user_to_card so it can run per account without an email; switch_everyone_to_card runs
-- it for every wallet account and stays, so the launch runbook can rerun it once a skipped
-- account's wallet gift is delivered (design/operations.md > Card payments > Launch day).
-- Expand-only (E7): new functions, a column default and one data change. Run on every
-- environment. Turning it off is connect_enabled 0, as for step 1.
create function concierge.switch_user_to_card(p_user uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  a concierge.accounts;
begin
  select * into a from concierge.accounts where user_id = p_user for update;
  if not found then
    return 'no_account';
  end if;
  if a.funding_mode = 'connect' then
    return 'already';
  end if;
  if a.zinc_connected_at is not null then
    return 'still_connected';
  end if;
  -- A placed or shipped gift is still on its way: its tracking, cancel and refund events
  -- would reach the app webhook, which ignores wallet orders.
  if exists (select 1 from concierge.orders o
              where o.user_id = p_user and o.funding_mode = 'zinc_wallet'
                and (o.status in ('held', 'placing', 'unconfirmed', 'placed', 'shipped') or (o.status = 'failed' and not o.resolved))) then
    return 'wallet_order_open';
  end if;
  update concierge.accounts set funding_mode = 'connect' where user_id = p_user;
  return 'switched';
end;
$$;
revoke all on function concierge.switch_user_to_card(uuid) from public, anon, authenticated;
grant execute on function concierge.switch_user_to_card(uuid) to service_role;

create or replace function concierge.switch_account_to_card(p_email text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select u.id from auth.users u where lower(u.email) = lower(p_email));
begin
  if v_user is null then
    return 'no_account';
  end if;
  return concierge.switch_user_to_card(v_user);
end;
$$;

-- Returns how many accounts got each answer, e.g. {"switched": 5, "still_connected": 1}.
create function concierge.switch_everyone_to_card()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_counts jsonb := '{"switched": 0}';
  v_user uuid;
  v_result text;
begin
  for v_user in select user_id from concierge.accounts where funding_mode = 'zinc_wallet' order by user_id loop
    v_result := concierge.switch_user_to_card(v_user);
    v_counts := v_counts || jsonb_build_object(v_result, coalesce((v_counts ->> v_result)::int, 0) + 1);
  end loop;
  return v_counts;
end;
$$;
revoke all on function concierge.switch_everyone_to_card() from public, anon, authenticated;
grant execute on function concierge.switch_everyone_to_card() to service_role;

alter table concierge.accounts alter column funding_mode set default 'connect';

do $$
begin
  raise notice 'card launch step 2: %', concierge.switch_everyone_to_card();
end $$;
