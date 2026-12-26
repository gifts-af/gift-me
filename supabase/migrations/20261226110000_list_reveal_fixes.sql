-- Fixes to the claimed-gifts reveal (T131), before it's switched on.

-- 1. A gift its claimer bought after claiming it by hand keeps a plain claim
-- (for_order = false), but its order is just as live. So every claim with a
-- claimer is asked about, not only for_order ones: list_items_awaiting_delivery
-- already matches on the claimer's own idea and order. A Valentine's reveal must
-- also name its friends.
create or replace function lists.make_reveal(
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
  -- A Valentine's reveal takes only its friends' claims; without them it would take everyone's.
  if p_kind = 'valentines' and p_only_claimers is null then
    raise exception 'a Valentine''s reveal needs p_only_claimers' using errcode = '22023';
  end if;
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
       where c.item_id = any(v_items) and c.claimer_id is not null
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

-- 2. The lists the daily step looks at: each list with a live claim, the one
-- revealed longest ago first (never revealed first of all), so a cap never
-- skips the same lists every day.
create function lists.lists_to_reveal(p_limit integer)
returns table (id uuid, owner_id uuid, last_cutoff date)
language sql
stable
security definer
set search_path = ''
as $$
  select l.id, l.owner_id, l.last_cutoff
    from lists.lists l
   where exists (select 1 from lists.list_items i join lists.gift_claims c on c.item_id = i.id where i.list_id = l.id)
   order by l.last_cutoff nulls first, l.id
   limit p_limit;
$$;

revoke execute on function lists.lists_to_reveal(integer) from public, anon, authenticated;
grant execute on function lists.lists_to_reveal(integer) to service_role;
