-- A week after a list owner's occasion, the gifts claimed for it move into the
-- list's archive, a Claimed section everyone with the link sees, and the owner
-- is told (planning decision 73, which revises 39; T131; ALL-230). The daily
-- tick decides when (packages/core reveals.ts) and calls make_reveal, which
-- moves the gifts in one transaction under the list's lock. Off until
-- list_reveal_enabled is 1.

-- ─── Tables ─────────────────────────────────────────────────────────────────

-- The last day already revealed; a list with none starts at list_reveal_since.
alter table lists.lists add column last_cutoff date;

create table lists.reveals (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references lists.lists (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  -- 'group': the owner's occasions, joined when close; 'valentines': only the
  -- claims of friends who have Valentine's Day on, made after Christmas.
  kind text not null check (kind in ('group', 'valentines')),
  first_day date not null,
  cutoff date not null,
  occasions text[] not null check (occasions <@ array['birthday', 'christmas', 'anniversary', 'valentines_day']),
  -- Made long after its day (the job was off or down): archived, never announced.
  late boolean not null,
  seen_at timestamptz,
  email_claimed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (list_id, kind, cutoff)
);
create index reveals_owner_id_idx on lists.reveals (owner_id);

alter table lists.reveals enable row level security;
revoke all on lists.reveals from anon, authenticated;
grant select on lists.reveals to authenticated;
create policy "Owners can read their reveals" on lists.reveals
  for select to authenticated using (owner_id = (select auth.uid()));

-- A copy of each revealed gift, so it outlives the item it came from. The id is
-- the item's, which is also its photo's file name. The claimer's id is kept only
-- so erasing their account can clear their name; no one reads it.
create table lists.archived_gifts (
  id uuid primary key,
  reveal_id uuid not null references lists.reveals (id) on delete cascade,
  list_id uuid not null references lists.lists (id) on delete cascade,
  position integer not null,
  name text not null,
  price_cents integer not null,
  image_url text,
  product_url text,
  has_photo boolean not null,
  added_at timestamptz not null,
  claimer_id uuid references auth.users (id) on delete set null,
  claimer_name text not null,
  claimed_at timestamptz not null
);
create index archived_gifts_reveal_id_idx on lists.archived_gifts (reveal_id);
create index archived_gifts_list_id_idx on lists.archived_gifts (list_id);
create index archived_gifts_claimer_id_idx on lists.archived_gifts (claimer_id);

-- No policies: the owner reads it through my_archive, everyone else through
-- get_shared_list, so a claimer's id never reaches a browser (T42).
alter table lists.archived_gifts enable row level security;
revoke all on lists.archived_gifts from anon, authenticated;

-- An erased claimer is "Someone", as the privacy page promises.
create function lists.archived_claimer_erased()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.claimer_name := 'Someone';
  return new;
end;
$$;
create trigger archived_claimer_erased before update of claimer_id on lists.archived_gifts
  for each row when (old.claimer_id is not null and new.claimer_id is null)
  execute function lists.archived_claimer_erased();

-- An archived gift's photo goes when the archive row does (the list deleted).
create trigger queue_archived_photo after delete on lists.archived_gifts
  for each row when (old.has_photo) execute function lists.queue_deleted_photo();

-- ─── Photo cleanup ──────────────────────────────────────────────────────────
-- As in 20261121100000_extension_add.sql, but a path whose gift is archived is
-- skipped too: moving a gift deletes its item, which queues its photo.

create or replace function lists.take_photo_deletions(p_limit integer, p_older_than interval)
returns setof text
language sql
volatile
security invoker
set search_path = ''
as $$
  select d.path from lists.photo_deletions d
   where d.queued_at <= now() - p_older_than
     and not exists (select 1 from lists.list_items i where i.id::text || '.jpg' = d.path)
     and not exists (select 1 from lists.archived_gifts a where a.id::text || '.jpg' = d.path)
   order by d.queued_at, d.path
   limit p_limit
   for update of d skip locked;
$$;

-- ─── What lists asks the concierge (T19) ────────────────────────────────────

-- Of these for_order claims, the items whose claimer has an order for them
-- still under way (the live statuses, as card_launch_everyone counts them).
-- Delivered, cancelled, refunded and resolved failures never hold a gift.
create function concierge.list_items_awaiting_delivery(p_claims jsonb)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select distinct x.item_id
    from jsonb_to_recordset(coalesce(p_claims, '[]'::jsonb)) as x (item_id uuid, claimer_id uuid)
    join concierge.gift_ideas gi on gi.list_item_id = x.item_id and gi.user_id = x.claimer_id
    join concierge.orders o on o.idea_id = gi.id and o.user_id = x.claimer_id
   where o.status in ('held', 'placing', 'unconfirmed', 'placed', 'shipped')
      or (o.status = 'failed' and not o.resolved);
$$;

-- Enabled anniversary and Valentine's Day occasions on these people.
create function concierge.occasions_for_people(p_person_ids uuid[])
returns table (person_id uuid, kind text, month integer, day integer)
language sql
stable
security definer
set search_path = ''
as $$
  select o.person_id, o.kind, o.month, o.day
    from concierge.occasions o
    join public.people p on p.id = o.person_id and p.deleted_at is null
   where o.person_id = any(p_person_ids)
     and o.enabled
     and o.kind in ('anniversary', 'valentines_day');
$$;

-- The people linked to a list through a current link, and whether the list's
-- owner has linked their buyer back (follows a list the buyer owns). Only those
-- buyers' anniversaries count, so a stranger with the link can't set a date.
create function lists.linked_people(p_list_id uuid)
returns table (person_id uuid, buyer_id uuid, linked_back boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select pl.person_id, pl.buyer_id, exists (
           select 1
             from lists.person_links back
             join lists.lists bl on bl.id = back.list_id and bl.share_token = back.share_token
            where back.buyer_id = l.owner_id and bl.owner_id = pl.buyer_id
         )
    from lists.person_links pl
    join lists.lists l on l.id = pl.list_id and l.share_token = pl.share_token
   where pl.list_id = p_list_id;
$$;

-- ─── make_reveal ────────────────────────────────────────────────────────────
-- Moves the gifts claimed before p_before (and from p_after, and by
-- p_only_claimers, when given) into the archive, as one reveal. Answers
-- {"status": "none"} when there's nothing to move (a group still moves
-- last_cutoff), "exists" when this reveal was already made, or "made" with the
-- reveal's id and gift count. Locking the list first serialises it with saves
-- and other runs; bumping updated_at sends an open My list a GL409, whose
-- rebase drops the moved gifts.

create function lists.make_reveal(
  p_list_id uuid, p_kind text, p_first date, p_cutoff date,
  p_after timestamptz, p_before timestamptz, p_occasions text[], p_late boolean, p_only_claimers uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_items uuid[];
  v_held uuid[];
  v_reveal uuid;
  v_count integer;
begin
  select owner_id into v_owner from lists.lists where id = p_list_id for update;
  if not found or coalesce(concierge.setting_int('list_reveal_enabled'), 0) <> 1 then
    return jsonb_build_object('status', 'none');
  end if;

  -- Locked, so an unclaim can't slip between the copy and the delete.
  select coalesce(array_agg(s.item_id), '{}') into v_items from (
    select c.item_id
      from lists.gift_claims c
      join lists.list_items i on i.id = c.item_id
     where i.list_id = p_list_id
       and c.claimed_at < p_before
       and (p_after is null or c.claimed_at >= p_after)
       and (p_only_claimers is null or c.claimer_id = any(p_only_claimers))
     for update of c
  ) s;

  select coalesce(array_agg(h), '{}') into v_held
    from concierge.list_items_awaiting_delivery((
      select jsonb_agg(jsonb_build_object('item_id', c.item_id, 'claimer_id', c.claimer_id))
        from lists.gift_claims c
       where c.item_id = any(v_items) and c.for_order
    )) h;
  v_items := array(select unnest(v_items) except select unnest(v_held));

  if cardinality(v_items) = 0 then
    if p_kind = 'group' then
      update lists.lists set last_cutoff = greatest(last_cutoff, p_cutoff) where id = p_list_id;
    end if;
    return jsonb_build_object('status', 'none');
  end if;

  insert into lists.reveals (list_id, owner_id, kind, first_day, cutoff, occasions, late)
  values (p_list_id, v_owner, p_kind, p_first, p_cutoff, p_occasions, p_late)
  on conflict (list_id, kind, cutoff) do nothing
  returning id into v_reveal;
  if v_reveal is null then
    return jsonb_build_object('status', 'exists');
  end if;

  insert into lists.archived_gifts
    (id, reveal_id, list_id, position, name, price_cents, image_url, product_url, has_photo, added_at,
     claimer_id, claimer_name, claimed_at)
  select i.id, v_reveal, p_list_id, i.position, i.name, i.price_cents, i.image_url, i.product_url, i.has_photo, i.added_at,
         c.claimer_id, c.claimer_name, c.claimed_at
    from lists.list_items i
    join lists.gift_claims c on c.item_id = i.id
   where i.id = any(v_items);
  get diagnostics v_count = row_count;

  delete from lists.list_items where id = any(v_items);

  update lists.lists
     set updated_at = clock_timestamp(),
         last_cutoff = case when p_kind = 'group' then greatest(last_cutoff, p_cutoff) else last_cutoff end
   where id = p_list_id;

  return jsonb_build_object('status', 'made', 'reveal_id', v_reveal, 'gifts', v_count);
end;
$$;

-- Claims the reveal's one email: the owner's address the first time, null after.
create function lists.claim_reveal_email(p_reveal_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  with claimed as (
    update lists.reveals set email_claimed_at = now()
     where id = p_reveal_id and email_claimed_at is null
    returning owner_id
  )
  select jsonb_build_object('to', p.email)
    from claimed c
    join public.profiles p on p.id = c.owner_id
   where p.email is not null;
$$;

-- ─── What the owner reads ───────────────────────────────────────────────────

-- The caller's reveals, newest first, each with its gifts. No claimer ids.
create function lists.my_archive()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'kind', r.kind, 'first_day', r.first_day, 'cutoff', r.cutoff,
      'occasions', to_jsonb(r.occasions), 'late', r.late, 'seen', r.seen_at is not null,
      'gifts', (select coalesce(jsonb_agg(jsonb_build_object(
                    'id', a.id, 'name', a.name, 'price_cents', a.price_cents, 'image_url', a.image_url,
                    'product_url', a.product_url, 'from', a.claimer_name
                  ) order by a.position), '[]'::jsonb)
                  from lists.archived_gifts a where a.reveal_id = r.id)
    ) order by r.cutoff desc, r.kind), '[]'::jsonb)
    from lists.reveals r
   where r.owner_id = auth.uid();
$$;

create function lists.mark_reveals_seen()
returns void
language sql
security definer
set search_path = ''
as $$
  update lists.reveals set seen_at = now() where owner_id = auth.uid() and seen_at is null;
$$;

-- ─── save_list_checked ──────────────────────────────────────────────────────
-- As in 20261219100000_list_item_unavailable.sql, but an incoming gift whose id
-- is archived on this list is dropped, so no client can bring it back. The save
-- runs as the caller, who can't read the archive, so it asks this.

create function lists.archived_ids(p_list_id uuid)
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select a.id::text
    from lists.archived_gifts a
    join lists.lists l on l.id = a.list_id
   where a.list_id = p_list_id and l.owner_id = auth.uid();
$$;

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
    -- An archived gift stays archived (ALL-230).
    where coalesce(item.value ->> 'id', '') not in (select lists.archived_ids(v_list_id))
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
-- As in 20261219100000_list_item_unavailable.sql, plus `archived`: the revealed
-- gifts, newest reveal first, with who each is from. Everyone with the link
-- sees it, forever (planning decision 73).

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
    ), '[]'::jsonb),
    'archived', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', a.id,
          'name', a.name,
          'price_cents', a.price_cents,
          'image_url', a.image_url,
          'product_url', a.product_url,
          'from', a.claimer_name,
          'occasions', to_jsonb(r.occasions),
          'year', extract(year from r.first_day)::int
        )
        order by r.cutoff desc, r.kind, a.position
      )
      from lists.archived_gifts a
      join lists.reveals r on r.id = a.reveal_id
      where a.list_id = l.id
    ), '[]'::jsonb)
  )
  from lists.lists l
  where l.share_token = p_token;
$$;

-- ─── Launch numbers ─────────────────────────────────────────────────────────
-- As in 20261130240000_launch_numbers_guest_claims.sql, but archived gifts and
-- claims still count: archiving deletes the items and claims they came from.

create or replace function concierge.launch_numbers(p_now timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with counted as (
    select u.id, u.created_at
    from auth.users u
    where u.deleted_at is null
      and not coalesce((select a.metrics_excluded from concierge.accounts a where a.user_id = u.id), false)
  ),
  since as (select p_now - interval '1 day' as t),
  gifts as (
    select i.list_id, i.added_at from lists.list_items i
    union all
    select a.list_id, a.added_at from lists.archived_gifts a
  ),
  claims as (
    select g.claimer_id, g.claimed_at from lists.gift_claims g
    union all
    select a.claimer_id, a.claimed_at from lists.archived_gifts a
  )
  select jsonb_build_object(
    'signups', jsonb_build_object(
      'day', (select count(*) from counted c, since s where c.created_at > s.t and c.created_at <= p_now),
      'total', (select count(*) from counted c where c.created_at <= p_now)),
    -- A list counts once it has a gift: every account has an empty one.
    'lists_started', jsonb_build_object(
      'day', (select count(*) from lists.lists l join counted c on c.id = l.owner_id, since s
              where (select min(g.added_at) from gifts g where g.list_id = l.id) > s.t
                and (select min(g.added_at) from gifts g where g.list_id = l.id) <= p_now),
      'total', (select count(*) from lists.lists l join counted c on c.id = l.owner_id
                where exists (select 1 from gifts g where g.list_id = l.id and g.added_at <= p_now))),
    'gifts_added', jsonb_build_object(
      'day', (select count(*) from gifts g join lists.lists l on l.id = g.list_id join counted c on c.id = l.owner_id, since s
              where g.added_at > s.t and g.added_at <= p_now),
      'total', (select count(*) from gifts g join lists.lists l on l.id = g.list_id join counted c on c.id = l.owner_id
                where g.added_at <= p_now)),
    -- Someone saved a shared list to one of their people.
    'lists_followed', jsonb_build_object(
      'day', (select count(*) from lists.person_links pl join counted c on c.id = pl.buyer_id, since s
              where pl.created_at > s.t and pl.created_at <= p_now),
      'total', (select count(*) from lists.person_links pl join counted c on c.id = pl.buyer_id where pl.created_at <= p_now)),
    'gifts_claimed', jsonb_build_object(
      'day', (select count(*) from claims g, since s
              where (g.claimer_id is null or g.claimer_id in (select c.id from counted c))
                and g.claimed_at > s.t and g.claimed_at <= p_now),
      'total', (select count(*) from claims g
                where (g.claimer_id is null or g.claimer_id in (select c.id from counted c))
                  and g.claimed_at <= p_now)),
    'people_added', jsonb_build_object(
      'day', (select count(*) from public.people p join counted c on c.id = p.user_id, since s
              where p.deleted_at is null and p.created_at > s.t and p.created_at <= p_now),
      'total', (select count(*) from public.people p join counted c on c.id = p.user_id
                where p.deleted_at is null and p.created_at <= p_now))
  );
$$;

-- ─── Grants ─────────────────────────────────────────────────────────────────

revoke execute on function lists.archived_claimer_erased() from public, anon, authenticated;
revoke execute on function concierge.list_items_awaiting_delivery(jsonb) from public, anon, authenticated;
revoke execute on function concierge.occasions_for_people(uuid[]) from public, anon, authenticated;
revoke execute on function lists.linked_people(uuid) from public, anon, authenticated;
revoke execute on function lists.make_reveal(uuid, text, date, date, timestamptz, timestamptz, text[], boolean, uuid[]) from public, anon, authenticated;
revoke execute on function lists.claim_reveal_email(uuid) from public, anon, authenticated;
revoke execute on function lists.my_archive() from public, anon;
revoke execute on function lists.archived_ids(uuid) from public, anon;
revoke execute on function lists.mark_reveals_seen() from public, anon;
grant execute on function concierge.list_items_awaiting_delivery(jsonb) to service_role;
grant execute on function concierge.occasions_for_people(uuid[]) to service_role;
grant execute on function lists.linked_people(uuid) to service_role;
grant execute on function lists.make_reveal(uuid, text, date, date, timestamptz, timestamptz, text[], boolean, uuid[]) to service_role;
grant execute on function lists.claim_reveal_email(uuid) to service_role;
grant execute on function lists.my_archive() to authenticated;
grant execute on function lists.archived_ids(uuid) to authenticated;
grant execute on function lists.mark_reveals_seen() to authenticated;

-- ─── Settings (T23) ─────────────────────────────────────────────────────────

insert into concierge.app_settings (key, value, description) values
  ('list_reveal_enabled', '0', 'Switch for revealing and archiving claimed gifts after an occasion: on only at exactly 1.'),
  ('list_reveal_email_enabled', '1', 'Switch for the email a list owner gets when a reveal is made: on only at exactly 1.'),
  ('list_reveal_delay_days', '7', 'Days after an occasion (the last of a group) that its claimed gifts are revealed.'),
  ('list_reveal_join_days', '60', 'A counting occasion this many days or fewer after another holds its reveal back, so both are revealed together.'),
  ('list_reveal_catch_up_days', '14', 'A reveal made more than this many days after its day is archived without an email or pop-up.'),
  ('list_reveal_batch_max', '500', 'Most lists the daily reveal step looks at in one run; the rest wait for the next day.'),
  ('list_reveal_since', '"2026-12-01"', 'Where a list with no reveal yet starts looking for occasions (YYYY-MM-DD); earlier claims join its first reveal.')
on conflict (key) do nothing;
