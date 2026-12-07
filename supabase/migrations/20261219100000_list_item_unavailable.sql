-- A list gift the store removed shows as no longer available (T128).
--
-- When a purchase of a list gift fails because the store removed the product (Zinc's
-- product_not_found or product_unavailable, not a sell-out), the concierge asks the lists product
-- to mark that gift, so the next person buying from the list isn't sent to the same failure. The
-- shared list and My list say so, and Buy by GiftsAF isn't offered for it. The owner clears it by
-- giving the gift a new link.
--
-- Expand only (E7):
--   * lists.list_items.unavailable_at: when the store was found not to sell it; null is fine.
--   * lists.mark_item_unavailable(item, link): how the server sets it (T19: the concierge never
--     writes lists tables). Only while the gift still has the link that failed, so a late failure
--     on an old link never marks the owner's new one. Idempotent: a second mark keeps the first.
--     (The owner's own-rows rules let them change their own gifts; the app never sets it.)
--   * a trigger that clears it whenever the gift's link changes, from any save.
--   * lists.item_shared, the gate every buy of a list gift passes in SQL (approve_round,
--     replace_failed_order, buy_list_gift, buy_direct_gift, the next-best idea), now also needs
--     the gift unmarked, so an idea offered before the mark can't be bought.
--   * save_list_checked, get_shared_list and person_list redefined to carry `unavailable`, a
--     boolean: nobody but the server sees when it was marked.
--   * list_gift_unavailable_enabled (1): 0 stops new marks (the off switch). Gifts already marked
--     keep their mark; clear them with an update (design/operations.md > Card failure codes).

alter table lists.list_items
  add column unavailable_at timestamptz;

comment on column lists.list_items.unavailable_at is
  'When a purchase found the store no longer sells this gift (Zinc product_not_found or product_unavailable). Null when buyable as far as we know. Cleared when the link changes (T128).';

insert into concierge.app_settings (key, value, description) values
  ('list_gift_unavailable_enabled', '1',
   'When a list gift''s purchase fails because the store removed the product, mark the gift unavailable so it isn''t offered for Buy again. 0 stops new marks (T128).')
on conflict (key) do nothing;

-- ─── mark_item_unavailable ──────────────────────────────────────────────────
-- 'marked' when this call marked it, 'already' when it was marked before, 'changed' when the
-- gift's link is no longer the one that failed, 'not_found' for no such gift, 'off' when the
-- setting is off.

create function lists.mark_item_unavailable(p_item_id uuid, p_product_url text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_marked timestamptz;
begin
  if coalesce(concierge.setting_int('list_gift_unavailable_enabled'), 0) <> 1 then
    return 'off';
  end if;
  select product_url, unavailable_at into v_url, v_marked from lists.list_items where id = p_item_id for update;
  if not found then
    return 'not_found';
  end if;
  if v_url is distinct from p_product_url then
    return 'changed';
  end if;
  if v_marked is not null then
    return 'already';
  end if;
  update lists.list_items set unavailable_at = now() where id = p_item_id;
  return 'marked';
end;
$$;

revoke all on function lists.mark_item_unavailable(uuid, text) from public, anon, authenticated;
grant execute on function lists.mark_item_unavailable(uuid, text) to service_role;

-- ─── a new link clears it ───────────────────────────────────────────────────

create function lists.clear_unavailable_on_new_link()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.unavailable_at := null;
  return new;
end;
$$;

create trigger clear_unavailable_on_new_link before update on lists.list_items
  for each row
  when (old.product_url is distinct from new.product_url and new.unavailable_at is not null)
  execute function lists.clear_unavailable_on_new_link();

revoke execute on function lists.clear_unavailable_on_new_link() from public, anon, authenticated;

-- ─── item_shared ────────────────────────────────────────────────────────────
-- As in 20261122160000_approval.sql, and the gift not marked: every caller asks it before buying.

create or replace function lists.item_shared(p_item_id uuid, p_person_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from lists.active_link(p_person_id) a
      join lists.list_items i on i.list_id = a.list_id
     where i.id = p_item_id
       and i.unavailable_at is null
  );
$$;

-- ─── save_list_checked ──────────────────────────────────────────────────────
-- As in 20261203100000_list_item_favorite.sql; the answer carries `unavailable`. A save never
-- sets it: only mark_item_unavailable and the trigger above do.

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
          'note', i.note, 'favorite', i.favorite, 'unavailable', i.unavailable_at is not null
        ) order by i.position)
        from lists.list_items i
       where i.list_id = v_list_id
    ), '[]'::jsonb)
  );
end;
$$;


-- ─── get_shared_list ────────────────────────────────────────────────────────
-- As in 20261203100000_list_item_favorite.sql, with unavailable_at.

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
          'unavailable', i.unavailable_at is not null,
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

-- ─── person_list ────────────────────────────────────────────────────────────
-- As in 20261101180000_list_links_follow_sharing.sql, with unavailable_at, so the concierge
-- (Buy, ideas, the round page) leaves a removed gift out.

create or replace function lists.person_list(p_person_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_is_server boolean := coalesce(auth.jwt() ->> 'role', '') = 'service_role';
  v_list_id uuid;
begin
  perform 1 from public.people p
   where p.id = p_person_id
     and p.deleted_at is null
     and (v_is_server or p.user_id = auth.uid());
  if not found then
    raise exception 'Person not found' using errcode = 'P0002';
  end if;

  select a.list_id into v_list_id from lists.active_link(p_person_id) a;

  return (
    select jsonb_build_object(
      'title', l.title,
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
            'unavailable', i.unavailable_at is not null,
            'claimed', c.item_id is not null,
            'claimed_by_me', coalesce(c.claimer_id = auth.uid(), false)
          )
          order by i.position
        )
        from lists.list_items i
        left join lists.gift_claims c on c.item_id = i.id
        where i.list_id = l.id
      ), '[]'::jsonb)
    )
    from lists.lists l
    where l.id = v_list_id
  );
end;
$$;
