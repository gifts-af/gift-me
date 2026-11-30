-- A gift's favorite is saved with the list and shown on the share link (T107).
-- A save only changes it when the gift carries a real true or false, so an
-- older tab, a rolled-back deploy or a stray value never wipes a star.
begin;
\ir _helpers.psql
select plan(9);

select tests.create_user('fav@example.com') as a \gset

select is(
  (select value from concierge.app_settings where key = 'list_max_favorites'),
  '3',
  'the favorites limit is a setting, 3 by default'
);

select tests.act_as(:'a');
select lists.save_list_checked(null, null, '[
  {"name": "Starred", "price_cents": 100, "favorite": true},
  {"name": "Plain", "price_cents": 200}
]'::jsonb, null) as saved \gset
select (:'saved'::jsonb ->> 'id')::uuid as list_id \gset

select is(
  (select jsonb_agg(i -> 'favorite' order by i ->> 'name') from jsonb_array_elements(:'saved'::jsonb -> 'items') i),
  '[false, true]'::jsonb,
  'a new gift is a favorite only when sent as one, and the save answers with it'
);

-- Saves again with the same gifts, with `item_extra` merged into the starred one, from the latest version.
create function pg_temp.resave(item_extra text) returns jsonb language sql as $$
  select lists.save_list_checked(
    l.id, null,
    (select jsonb_agg(
        jsonb_build_object('id', i.id, 'name', i.name, 'price_cents', i.price_cents)
        || case when i.name = 'Starred' then item_extra::jsonb else '{}'::jsonb end
        order by i.position)
       from lists.list_items i where i.list_id = l.id),
    l.updated_at::text)
  from lists.lists l where l.owner_id = auth.uid()
$$;

select pg_temp.resave('{}');
select is((select favorite from lists.list_items where name = 'Starred'), true, 'a save with no favorite key keeps the star');

select pg_temp.resave('{"favorite": null}');
select is((select favorite from lists.list_items where name = 'Starred'), true, 'a null favorite keeps the star');

select lives_ok($$select pg_temp.resave('{"favorite": "yes"}')$$, 'a non-boolean favorite does not fail the save');
select is((select favorite from lists.list_items where name = 'Starred'), true, 'and keeps the star');

select pg_temp.resave('{"favorite": false}');
select is((select favorite from lists.list_items where name = 'Starred'), false, 'false un-stars it');

-- The share link carries it, for the owner and for anyone with the link.
select pg_temp.resave('{"favorite": true}');
select share_token as token from lists.lists where id = :'list_id' \gset
select is(
  (select i -> 'favorite' from jsonb_array_elements(lists.get_shared_list(:'token') -> 'items') i where i ->> 'name' = 'Starred'),
  'true'::jsonb,
  'the owner sees the favorite on their share link'
);
select tests.act_as_anon();
select is(
  (select i -> 'favorite' from jsonb_array_elements(lists.get_shared_list(:'token') -> 'items') i where i ->> 'name' = 'Starred'),
  'true'::jsonb,
  'anyone with the link sees it'
);

select * from finish();
rollback;
