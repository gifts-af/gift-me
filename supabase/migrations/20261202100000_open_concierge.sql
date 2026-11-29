-- The concierge open to everyone, with a saved card as the commitment. Access and paid
-- features are worked out, not stored: a new account has no accounts row until it saves
-- something, and the off switch (concierge_open) takes effect at once.
--
-- has_concierge_access: concierge_open is 1, or the account's own flag, or a saved card,
--   so switching the concierge off never strands anyone with a card.
-- has_paid_features: the admin flag, or a saved card while paying by card. Neither
--   connect_enabled nor concierge_open is in it: pausing card payments already stops buying,
--   and folding them in would make held gifts read "not allowed" during a pause.
-- Both read the card column, which signed-in users can't, so both become security definer.
-- Each answers false when a signed-in (or anonymous) request asks about someone other than
-- itself, so nobody can learn whether another user has a card; the server, the tick and
-- database functions running with no JWT get the real answer.
--
-- Being definer, neither is inlined into the queries that call it, so round_candidates and
-- round_idea_state run it once per row: a primary-key lookup each, fine at launch scale.
--
-- approve_round and replace_failed_order still read a missing accounts row as the wallet. That
-- path can't be reached: no row means no card and no admin flag, so no paid features, and the
-- app refuses to approve before calling them. Storage caps follow the card instead of access,
-- which everyone has once open. Same signatures, so create or replace keeps every grant.
-- Expand-only (E7). Turning it off: concierge_open 0. The card page itself stays closed to
-- accounts without paid features until concierge_open is 1 (startCardSession).

insert into concierge.app_settings (key, value, description) values
  ('concierge_open', '0', 'Switch for opening the concierge to everyone: 1 open, 0 closed. Closed, access is the account''s own flag or a saved card.'),
  ('storage_files_per_paid_account', '500', 'Most files an account with paid features from a saved card may keep in each of the person-photos and captures buckets. Admin-flag accounts have no cap.')
on conflict (key) do nothing;

update concierge.app_settings
   set description = 'Most files an account without paid features may keep in each of the person-photos and captures buckets.'
 where key = 'storage_files_per_account';

-- ─── has_concierge_access ──────────────────────────────────────────────────────
create or replace function concierge.has_concierge_access(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    -- A signed-in or anonymous request may ask only about itself.
    not (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') in ('authenticated', 'anon')
         and (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub') is distinct from p_user_id::text)
    and (
      -- A missing setting reads as closed.
      coalesce(concierge.setting_int('concierge_open') = 1, false)
      or coalesce((select a.concierge_access or a.stripe_payment_method_id is not null
                     from concierge.accounts a where a.user_id = p_user_id), false)
    );
$$;

-- ─── has_paid_features ─────────────────────────────────────────────────────────
-- No accounts row means no card, so no paid features; a row's funding_mode is never null.
create or replace function concierge.has_paid_features(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    -- A signed-in or anonymous request may ask only about itself.
    not (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') in ('authenticated', 'anon')
         and (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub') is distinct from p_user_id::text)
    and coalesce((select a.paid_features or (a.funding_mode = 'connect' and a.stripe_payment_method_id is not null)
                    from concierge.accounts a where a.user_id = p_user_id), false);
$$;

-- ─── may_store_file ────────────────────────────────────────────────────────────
-- As 20261129110000_storage_limits.sql, except the cap follows paid features, not access:
-- storage_files_per_account without them, storage_files_per_paid_account with a card, and
-- none for the admin flag. Captures are never pruned, so everyone else keeps a cap. A
-- missing setting still says no.
create or replace function concierge.may_store_file(p_bucket text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(current_setting('storage.operation', true), '') not like '%object.sign_upload_url'
    and (
      coalesce((select a.paid_features from concierge.accounts a where a.user_id = auth.uid()), false)
      or coalesce(
        (select count(*) from storage.objects o
          where o.bucket_id = p_bucket
            and o.name collate "C" >= auth.uid()::text || '/'
            and o.name collate "C" < auth.uid()::text || '0')
        < case when concierge.has_paid_features(auth.uid())
               then concierge.setting_int('storage_files_per_paid_account')
               else concierge.setting_int('storage_files_per_account') end,
        false
      )
    );
$$;

-- ─── turn_off_concierge_access ─────────────────────────────────────────────────
-- As 20261128110000_concierge_access.sql, except paid features are worked out, and any saved
-- card keeps access on, on either way of paying, as it does in has_concierge_access.
create or replace function concierge.turn_off_concierge_access(p_user_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_account concierge.accounts;
begin
  select * into v_account from concierge.accounts where user_id = p_user_id for update;
  if not found then
    return;
  end if;

  if concierge.has_paid_features(p_user_id) or v_account.stripe_payment_method_id is not null -- New.
     or v_account.zinc_api_key_secret_id is not null then
    raise exception 'This account has paid features, a saved card or a Zinc key, so access stays on';
  end if;
  if exists (
    select 1 from concierge.gift_rounds r
    where r.user_id = p_user_id and r.status not in ('complete', 'skipped')
  ) then
    raise exception 'This account has a gift round in progress, so access stays on';
  end if;

  update concierge.accounts set concierge_access = false, access_requested_at = null
  where user_id = p_user_id;
end;
$$;
