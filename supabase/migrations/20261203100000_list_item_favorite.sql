-- A gift can be one of the owner's favorites (T107, planning decision 69).
-- Friends see favorites first and tinted on the shared list; My list tints
-- them without moving them. Display only: nothing else reads it.
--
-- Expand only (E7): one new column, and save_list_checked and get_shared_list
-- redefined to carry it. A save changes a gift's favorite only when the gift
-- carries a real true or false. A missing key (code rolled back on Vercel, or
-- a tab opened before this deploy), null or any other value keeps it, so it
-- can't wipe stars it never knew about.
--
-- The limit, list_max_favorites, is enforced by My list only. Favorites are
-- display only, and a database limit could leave a second tab unable to save
-- after merging gave it one star too many (T107).
--
-- add_item (the extension and "Add to my list") leaves it false: a copied
-- gift doesn't bring the other person's star.

alter table lists.list_items
  add column favorite boolean not null default false;

comment on column lists.list_items.favorite is
  'One of the owner''s favorites: tinted everywhere, first on a friend''s view. My list allows list_max_favorites of them.';

insert into concierge.app_settings (key, value, description) values
  ('list_max_favorites', '3', 'Most gifts a list owner can star as favorites. My list enforces it; the database doesn''t, because favorites are display only (planning decision 69).')
on conflict (key) do nothing;

-- ─── save_list_checked ──────────────────────────────────────────────────────
-- As in 20261130230000_list_item_note.sql, with the favorite.

create or replace function lists.save_list_checked(p_list_id uuid, p_title text, p_items jsonb, p_expected text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_list_id uuid := p_list_id;
  v_expected timestamptz;
  v_updated_at timestamptz;
  v_share_token uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if v_list_id is null then
    perform pg_advisory_xact_lock(hashtextextended('lists.save_list_checked:' || auth.uid()::text, 0));
    if exists (select 1 from lists.lists where owner_id = auth.uid()) then
      raise exception 'The list has changed' using errcode = 'GL409';
    end if;
    insert into lists.lists (owner_id, title)
    values (auth.uid(), coalesce(nullif(trim(p_title), ''), 'My list'))
    returning id, updated_at, share_token into v_list_id, v_updated_at, v_share_token;
  else
    begin
      v_expected := p_expected::timestamptz;
    exception when others then
      raise exception 'The list has changed' using errcode = 'GL409';
    end;
    update lists.lists
       set updated_at = clock_timestamp(),
           title = coalesce(nullif(trim(p_title), ''), title)
     where id = v_list_id
       and owner_id = auth.uid()
       and updated_at = v_expected
    returning updated_at, share_token into v_updated_at, v_share_token;
    if not found then
      if exists (select 1 from lists.lists where id = v_list_id and owner_id = auth.uid()) then
        raise exception 'The list has changed' using errcode = 'GL409';
      end if;
      raise exception 'List not found' using errcode = 'P0002';
    end if;
  end if;

  with incoming as materialized (
    select
      case
        when existing.id is not null then existing.id
        when item.value ->> 'id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         and not exists (select 1 from lists.list_items taken where taken.id::text = item.value ->> 'id')
          then (item.value ->> 'id')::uuid
        else gen_random_uuid()
      end as id,
      existing.id is not null as is_existing,
      item.ord::integer as position,
      item.value ->> 'name' as name,
      (item.value ->> 'price_cents')::integer as price_cents,
      item.value ->> 'image_url' as image_url,
      item.value ->> 'product_url' as product_url,
      item.value ->> 'asin' as asin,
      coalesce(item.value ->> 'source', 'manual') as source,
      coalesce((item.value ->> 'added_at')::timestamptz, now()) as added_at,
      case
        -- Any whitespace, not only spaces, so a note of blank lines is none.
        when item.value ? 'note' then nullif(regexp_replace(item.value ->> 'note', '^\s+|\s+$', '', 'g'), '')
        else existing.note
      end as note,
      -- Only a real true or false changes it. A missing key, null or anything
      -- else keeps what's stored (false for a new gift), so a stray value
      -- can't fail the whole save with a cast error.
      case
        when jsonb_typeof(item.value -> 'favorite') = 'boolean' then (item.value ->> 'favorite')::boolean
        else coalesce(existing.favorite, false)
      end as favorite
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) with ordinality as item (value, ord)
    left join lists.list_items existing
      on existing.list_id = v_list_id
     and existing.id::text = item.value ->> 'id'
  ),
  removed as (
    delete from lists.list_items li
     where li.list_id = v_list_id
       and not exists (select 1 from incoming i where i.is_existing and i.id = li.id)
  ),
  kept as (
    update lists.list_items li
       set position = i.position,
           name = i.name,
           price_cents = i.price_cents,
           image_url = i.image_url,
           product_url = i.product_url,
           asin = i.asin,
           source = i.source,
           added_at = i.added_at,
           note = i.note,
           favorite = i.favorite
      from incoming i
     where i.is_existing and li.id = i.id
  )
  insert into lists.list_items
    (id, list_id, position, name, price_cents, image_url, product_url, asin, source, added_at, note, favorite)
  select id, v_list_id, position, name, price_cents, image_url, product_url, asin, source, added_at, note, favorite
    from incoming
   where not is_existing;

  return jsonb_build_object(
    'id', v_list_id,
    'updated_at', v_updated_at::text,
    'share_token', v_share_token,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', i.id, 'name', i.name, 'price_cents', i.price_cents, 'image_url', i.image_url,
          'product_url', i.product_url, 'asin', i.asin, 'source', i.source, 'added_at', i.added_at,
          'note', i.note, 'favorite', i.favorite
        ) order by i.position)
        from lists.list_items i
       where i.list_id = v_list_id
    ), '[]'::jsonb)
  );
end;
$$;

-- ─── get_shared_list ────────────────────────────────────────────────────────
-- As in 20261130230000_list_item_note.sql, with the favorite. Claims stay
-- hidden from the owner exactly as before (planning decision 39).

create or replace function lists.get_shared_list(p_token uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'title', l.title,
    'is_owner', coalesce(l.owner_id = auth.uid(), false),
    'card_enabled', coalesce(concierge.setting_int('list_link_card_enabled'), 0) = 1,
    'owner_name', case
      when coalesce(concierge.setting_int('list_link_card_enabled'), 0) = 1 then (
        select public.shown_name(pr.display_name) from public.profiles pr where pr.id = l.owner_id
      )
    end,
    'linked_person', case
      when auth.uid() is null or l.owner_id = auth.uid() then null
      else (
        select jsonb_build_object('id', p.id, 'name', p.name)
          from lists.person_links pl
          join public.people p on p.id = pl.person_id and p.deleted_at is null
         where pl.list_id = l.id
           and pl.share_token = l.share_token
           and pl.buyer_id = auth.uid()
           and p.user_id = auth.uid()
         order by pl.created_at desc
         limit 1
      )
    end,
    'viewer', jsonb_build_object(
      'signed_in', auth.uid() is not null,
      'name', lists.viewer_display_name()
    ),
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', i.id,
          'name', i.name,
          'price_cents', i.price_cents,
          'image_url', i.image_url,
          'product_url', i.product_url,
          'asin', i.asin,
          'source', i.source,
          'added_at', i.added_at,
          'note', i.note,
          'favorite', i.favorite,
          'claim', case
            when c.item_id is null or l.owner_id = auth.uid() then null
            else jsonb_build_object(
              'name', c.claimer_name,
              'mine', coalesce(c.claimer_id = auth.uid(), false)
            )
          end
        )
        order by i.position
      )
      from lists.list_items i
      left join lists.gift_claims c on c.item_id = i.id
      where i.list_id = l.id
    ), '[]'::jsonb)
  )
  from lists.lists l
  where l.share_token = p_token;
$$;
