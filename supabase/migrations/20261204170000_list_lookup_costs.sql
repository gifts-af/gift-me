-- What pasted Amazon links and the daily photo repair cost. Each makes a Zinc product lookup
-- (zinc_lookup_cents) that was only traced in lists.amazon_lookups, which is pruned daily.
-- Expand only: two new cost kinds, and cost_per_gift gains listLookupCents. These lookups
-- aren't part of a concierge gift, so they stay out of lookupCents and the fee's fixed part.

-- ─── cost_events: two new kinds ──────────────────────────────────────────────
alter table concierge.cost_events drop constraint cost_events_kind_check;
alter table concierge.cost_events
  add constraint cost_events_kind_check check (kind in (
    'ai_ideas', 'lookup_ideas', 'ai_capture', 'lookup_price_check',
    'zinc_order_fee', 'card_fee',
    'lookup_paste', 'lookup_photo_repair' -- New.
  ));

-- ─── cost_per_gift ─────────────────────────────────────────────────────────────
-- As before, plus listLookupCents: pasted links and photo repair, not excluded. Excluded rows
-- of those kinds join excludedCents through the costs CTE.
create or replace function concierge.cost_per_gift(p_now timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_enabled integer := concierge.setting_int('cost_tracking_enabled');
  v_days integer;
  v_fee integer;
  v_since timestamptz;
  v_start timestamptz;
  v_result jsonb;
begin
  if v_enabled is null then
    raise exception 'cost_per_gift: missing setting cost_tracking_enabled';
  end if;
  if v_enabled = 0 then
    return null;
  end if;

  v_days := concierge.setting_int('cost_window_days');
  v_fee := concierge.setting_int('zinc_order_fee_cents');
  select (s.value #>> '{}')::timestamptz into v_since from concierge.app_settings s where s.key = 'cost_tracking_since';
  if v_days is null then
    raise exception 'cost_per_gift: missing setting cost_window_days';
  end if;
  if v_since is null then
    raise exception 'cost_per_gift: missing setting cost_tracking_since';
  end if;
  if v_fee is null then
    raise exception 'cost_per_gift: missing setting zinc_order_fee_cents';
  end if;

  v_start := greatest(p_now - make_interval(days => v_days), v_since);

  with gifts as (
    select o.placed_at
      from concierge.orders o
     where o.status in ('placed', 'shipped', 'delivered')
       and o.placed_at > v_start and o.placed_at <= p_now
       and not coalesce((select a.costs_excluded from concierge.accounts a where a.user_id = o.user_id), false)
  ),
  costs as (
    select c.kind, c.cents, c.estimated, c.excluded
      from concierge.cost_events c
     where c.created_at > v_start and c.created_at <= p_now
       and c.kind in ('ai_ideas', 'ai_capture', 'lookup_ideas', 'lookup_price_check', 'lookup_paste', 'lookup_photo_repair')
  ),
  -- What card orders actually paid Zinc and the card company, per order. Excluded rows
  -- are kept here, for excludedCents.
  card_costs as (
    select c.kind, c.cents, c.excluded
      from concierge.cost_events c
     where c.created_at > v_start and c.created_at <= p_now
       and c.kind in ('zinc_order_fee', 'card_fee')
  ),
  months as (
    select b.month, array_agg(b.vendor order by b.vendor) as vendors, sum(b.cents) as cents
      from concierge.monthly_bills b
     where (b.month::timestamp at time zone 'utc') >= v_start
       and ((b.month + interval '1 month') at time zone 'utc') <= p_now
     group by b.month
  )
  select jsonb_build_object(
    'since', to_char(v_start at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'windowDays', v_days,
    'gifts', (select count(*) from gifts),
    'aiCents', (select coalesce(sum(cents), 0) from costs where not excluded and kind in ('ai_ideas', 'ai_capture')),
    'lookupCents', (select coalesce(sum(cents), 0) from costs where not excluded and kind in ('lookup_ideas', 'lookup_price_check')),
    -- New: lookups made for lists, not for a concierge gift.
    'listLookupCents', (select coalesce(sum(cents), 0) from costs where not excluded and kind in ('lookup_paste', 'lookup_photo_repair')),
    'aiRecords', (select count(*) from costs where not excluded and kind in ('ai_ideas', 'ai_capture')),
    'aiEstimated', (select count(*) from costs where not excluded and estimated and kind in ('ai_ideas', 'ai_capture')),
    'bills', coalesce((select jsonb_agg(jsonb_build_object('month', to_char(m.month, 'YYYY-MM-DD'), 'vendors', to_jsonb(m.vendors)) order by m.month)
                         from months m), '[]'::jsonb),
    'billCents', (select coalesce(sum(cents), 0) from months),
    'billGifts', (select count(*) from gifts g
                   where exists (select 1 from months m
                                  where (g.placed_at at time zone 'utc') >= m.month
                                    and (g.placed_at at time zone 'utc') < m.month + interval '1 month')),
    'orderFeeCents', v_fee,
    -- Card orders settled, with their own Zinc and card fees; orderFeeCents stays the wallet
    -- setting. A store-cancelled card order keeps its rows, so this counts settled orders, not
    -- completed gifts.
    'cardGifts', (select count(*) from card_costs where not excluded and kind = 'zinc_order_fee'),
    'zincFeeCents', (select coalesce(sum(cents), 0) from card_costs where not excluded and kind = 'zinc_order_fee'),
    -- An order settled with no total has no card_fee row, so the card fee is averaged over these.
    'cardFeeOrders', (select count(*) from card_costs where not excluded and kind = 'card_fee'),
    'cardFeeCents', (select coalesce(sum(cents), 0) from card_costs where not excluded and kind = 'card_fee'),
    -- An excluded account's card costs are counted here too.
    'excludedCents', (select coalesce(sum(cents), 0) from costs where excluded)
                     + (select coalesce(sum(cents), 0) from card_costs where excluded))
  into v_result;

  return v_result;
end;
$$;
