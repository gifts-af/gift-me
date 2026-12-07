-- My list's "Install the iPhone shortcut" line is hidden per account once it's
-- used or dismissed: profiles.iphone_shortcut_hidden_at, set by its owner only.
begin;
\ir _helpers.psql
select plan(4);

select tests.create_user('shortcut-a@example.com') as a \gset
select tests.create_user('shortcut-b@example.com') as b \gset

select is(
  (select iphone_shortcut_hidden_at from public.profiles where id = :'a'),
  null,
  'a new account still sees the link'
);

select tests.act_as(:'a');
update public.profiles set iphone_shortcut_hidden_at = now() where id = :'a';
update public.profiles set iphone_shortcut_hidden_at = now() where id = :'b';
reset role;

select isnt(
  (select iphone_shortcut_hidden_at from public.profiles where id = :'a'),
  null,
  'the owner can hide it on their account'
);
select is(
  (select iphone_shortcut_hidden_at from public.profiles where id = :'b'),
  null,
  'nobody can hide it on someone else''s account'
);

select tests.act_as(:'a');
select throws_ok(
  $$update public.profiles set email = 'x@example.com' where id = auth.uid()$$,
  '42501',
  null,
  'the new grant opens no other column'
);
reset role;

select * from finish();
rollback;
