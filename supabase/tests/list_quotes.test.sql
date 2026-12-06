-- Kept list gift quotes (T123): the setting, and the table is the server's alone.
begin;
\ir _helpers.psql
select plan(6);

select is(concierge.setting_int('list_quote_reuse_hours'), 24, 'a list gift''s quote is reused for 24 hours');

select table_privs_are('concierge', 'list_quotes', 'authenticated', array[]::text[], 'signed-in people can''t touch the table');
select table_privs_are('concierge', 'list_quotes', 'anon', array[]::text[], 'anon can''t touch the table');
select is((select relrowsecurity from pg_class where oid = 'concierge.list_quotes'::regclass), true, 'row level security is on');
select hasnt_column('concierge', 'list_quotes', 'user_id', 'no user is kept with a quote');
select function_privs_are('concierge', 'prune_limit_rows', array[]::text[], 'authenticated', array[]::text[], 'signed-in people can''t prune');

select * from finish();
rollback;
