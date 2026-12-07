-- A list gift the store removed (T128): marked unavailable by the server, once, only while it
-- still has the link that failed, behind a setting; read back by every list read as a yes or no;
-- no longer buyable through item_shared; cleared when the owner changes its link.
begin;
\ir _helpers.psql
select plan(19);

select tests.create_user('gone-owner@example.com') as owner \gset
select tests.create_user('gone-other@example.com') as other \gset

select is(
  (select value from concierge.app_settings where key = 'list_gift_unavailable_enabled'),
  '1',
  'marking removed list gifts is a setting, on by default'
);

select tests.act_as(:'owner');
select lists.save_list_checked(null, null, '[
  {"name": "Removed mug", "price_cents": 1500, "product_url": "https://www.amazon.com/dp/B000000001"},
  {"name": "Fine scarf", "price_cents": 2500, "product_url": "https://www.amazon.com/dp/B000000002"}
]'::jsonb, null) as saved \gset
select (:'saved'::jsonb ->> 'id')::uuid as list_id \gset
select id as item_id from lists.list_items where name = 'Removed mug' \gset
select share_token as token from lists.lists where id = :'list_id' \gset

select ok(
  not has_function_privilege('authenticated', 'lists.mark_item_unavailable(uuid, text)', 'execute')
  and not has_function_privilege('anon', 'lists.mark_item_unavailable(uuid, text)', 'execute')
  and has_function_privilege('service_role', 'lists.mark_item_unavailable(uuid, text)', 'execute'),
  'only the server can call the mark'
);

-- The buyer's person, linked to the list.
select tests.reset_role();
insert into public.people (user_id, name, relationship) values (:'other', 'Owner', 'friend') returning id as person_id \gset
insert into lists.person_links (person_id, list_id, buyer_id, share_token)
  values (:'person_id', :'list_id', :'other', :'token');

select tests.act_as_server();
select is(lists.item_shared(:'item_id', :'person_id'), true, 'before the mark the gift can be bought');
select is(lists.mark_item_unavailable(:'item_id', 'https://www.amazon.com/dp/B000000099'), 'changed', 'a failure on another link marks nothing');
select is(lists.mark_item_unavailable(:'item_id', 'https://www.amazon.com/dp/B000000001'), 'marked', 'the first mark on its link marks it');
select is(lists.mark_item_unavailable(:'item_id', 'https://www.amazon.com/dp/B000000001'), 'already', 'a second mark changes nothing');
select is(lists.mark_item_unavailable(gen_random_uuid(), 'https://www.amazon.com/dp/B000000001'), 'not_found', 'an unknown gift is not found');
select isnt((select unavailable_at from lists.list_items where id = :'item_id'), null, 'the gift has the time it was marked');
select is((select unavailable_at from lists.list_items where name = 'Fine scarf'), null, 'the other gift is untouched');
select is(lists.item_shared(:'item_id', :'person_id'), false, 'a marked gift fails item_shared, so no SQL buy path takes it');

select is(
  (select i -> 'unavailable' from jsonb_array_elements(lists.person_list(:'person_id') -> 'items') i where i ->> 'id' = :'item_id'),
  'true'::jsonb,
  'person_list says it, as a yes or no'
);

select tests.act_as_anon();
select ok(
  not exists (select 1 from jsonb_array_elements(lists.get_shared_list(:'token') -> 'items') i where i ? 'unavailable_at'),
  'the share link never carries when it was marked'
);
select is(
  (select i -> 'unavailable' from jsonb_array_elements(lists.get_shared_list(:'token') -> 'items') i where i ->> 'name' = 'Removed mug'),
  'true'::jsonb,
  'the share link says it, as a yes or no'
);

-- A save that keeps the link keeps the mark, and answers with it.
select tests.act_as(:'owner');
select lists.save_list_checked(
  :'list_id', null,
  (select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name || '!', 'price_cents', i.price_cents, 'product_url', i.product_url) order by i.position)
     from lists.list_items i where i.list_id = :'list_id'),
  (select updated_at::text from lists.lists where id = :'list_id')
) as resaved \gset
select is(
  (select i -> 'unavailable' from jsonb_array_elements(:'resaved'::jsonb -> 'items') i where i ->> 'id' = :'item_id'),
  'true'::jsonb,
  'a save that keeps the link keeps the mark, and the save answers with it'
);

-- A new link clears it.
select lists.save_list_checked(
  :'list_id', null,
  (select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'price_cents', i.price_cents,
      'product_url', case when i.id = :'item_id'::uuid then 'https://www.amazon.com/dp/B000000009' else i.product_url end) order by i.position)
     from lists.list_items i where i.list_id = :'list_id'),
  (select updated_at::text from lists.lists where id = :'list_id')
);
select is((select unavailable_at from lists.list_items where id = :'item_id'), null, 'a new link clears the mark');

-- A late failure on the old link doesn't mark the new one.
select tests.act_as_server();
select is(lists.mark_item_unavailable(:'item_id', 'https://www.amazon.com/dp/B000000001'), 'changed', 'a late failure on the old link marks nothing');
select is(lists.item_shared(:'item_id', :'person_id'), true, 'and the new link can be bought');

-- Switched off: nothing is marked.
update concierge.app_settings set value = '0' where key = 'list_gift_unavailable_enabled';
select id as scarf_id from lists.list_items where name like 'Fine scarf%' \gset
select is(lists.mark_item_unavailable(:'scarf_id', 'https://www.amazon.com/dp/B000000002'), 'off', 'with the setting off nothing is marked');
select is((select unavailable_at from lists.list_items where id = :'scarf_id'), null, 'and the gift stays as it was');

select * from finish();
rollback;
