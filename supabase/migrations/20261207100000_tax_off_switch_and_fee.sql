-- Two fixes to PR 1's tax functions, both with the same signatures, so the code running now is
-- unaffected (E7):
--
--   1. tax_rate_bps: with tax_by_address_enabled at 0 it answers the flat rate before it reads
--      the learned tolerance or the buffer, so the off switch works whatever those hold. Copied
--      whole from 20261205130000_tax_buffer_zero_rate.sql; changed lines marked -- New.
--   2. reprice_person_ideas: the fee already in an idea's total is est_total_cents - goods_cents,
--      the fee approve_round checks re-priced totals against (and the app's repricedAt uses), not
--      est_total_cents - price - shipping - tax. They differ only on an idea whose goods_cents
--      isn't price + shipping + tax; one with no goods_cents keeps the old reading. Copied whole
--      from 20261205120000_reprice_ideas.sql; changed lines marked -- New.

create or replace function concierge.tax_rate_bps(p_user_id uuid, p_state text, p_zip text, p_owner_id uuid)
returns table (rate_bps integer, source text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_enabled integer := concierge.setting_int('tax_by_address_enabled');
  v_flat_pct integer := concierge.setting_int('idea_tax_estimate_pct');
  v_tolerance integer := concierge.setting_int('tax_learned_tolerance_bps');
  v_buffer integer := concierge.setting_int('tax_estimate_buffer_bps');
  v_state integer;
  v_learned integer;
begin
  if v_enabled is null or v_flat_pct is null then                                         -- New.
    raise exception 'tax_rate_bps: missing setting' using errcode = 'P0001';
  end if;
  if v_flat_pct < 0 then                                                                   -- New.
    raise exception 'tax_rate_bps: bad setting' using errcode = 'P0001';
  end if;
  -- Switched off: the flat rate, before the by-address settings are looked at, so the off   -- New.
  -- switch works whatever they hold.                                                        -- New.
  if v_enabled <> 1 then                                                                   -- New.
    return query select v_flat_pct * 100, 'flat'::text;                                    -- New.
    return;                                                                                -- New.
  end if;                                                                                  -- New.
  if v_tolerance is null or v_buffer is null then                                          -- New.
    raise exception 'tax_rate_bps: missing setting' using errcode = 'P0001';               -- New.
  end if;                                                                                  -- New.
  if v_tolerance < 0 or v_buffer < 0 then                                                  -- New.
    raise exception 'tax_rate_bps: bad setting' using errcode = 'P0001';                   -- New.
  end if;                                                                                  -- New.

  if p_state is not null then
    select t.combined_rate_bps into v_state
    from concierge.sales_tax_rates t
    where t.state_code = upper(p_state);
  end if;

  if v_state is null then
    return query select v_flat_pct * 100, 'flat'::text;
    return;
  end if;

  select ((o.tax_cents::bigint * 10000 + o.subtotal_cents / 2) / o.subtotal_cents)::integer into v_learned
  from concierge.orders o
  join concierge.order_addresses a on a.order_id = o.id
  where o.user_id = p_user_id
    and o.status in ('placed', 'shipped', 'delivered')
    and o.tax_cents >= 0
    and o.subtotal_cents > 0
    and upper(a.state) = upper(p_state)
    and left(a.zip, 5) = left(p_zip, 5)
    and case when p_owner_id is null then o.address_source is distinct from 'shared'
             else o.address_source = 'shared' and o.address_owner_id = p_owner_id end
  order by o.created_at desc, o.id desc
  limit 1;

  if v_learned is not null and abs(v_learned - v_state) <= v_tolerance then
    return query select v_learned, 'learned'::text;
  else
    -- A state with no sales tax has no local tax to run above its average: no buffer.
    return query select v_state + case when v_state = 0 then 0 else v_buffer end, 'state'::text;
  end if;
end;
$$;

create or replace function concierge.reprice_person_ideas(p_user_id uuid, p_person_id uuid, p_rate_bps integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_enabled integer := concierge.setting_int('tax_by_address_enabled');
  v_margin integer := concierge.setting_int('fee_part_ai_cents') + concierge.setting_int('fee_part_running_cents');
  v_zinc_fee integer := concierge.setting_int('zinc_fee_cents');
  v_card_bps integer := concierge.setting_int('card_fee_bps');
  v_card_fixed integer := concierge.setting_int('card_fee_fixed_cents');
  v_card boolean;
  v_count integer;
begin
  if v_enabled is null or v_margin is null or v_zinc_fee is null or v_card_bps is null or v_card_fixed is null then
    raise exception 'reprice_person_ideas: missing setting' using errcode = 'P0001';
  end if;
  if v_enabled <> 1 or p_rate_bps is null or p_rate_bps not between 0 and 2000 then
    return 0;
  end if;

  -- How the buyer pays, as readPayer reads it: no accounts row pays by card.
  select coalesce((select a.funding_mode from concierge.accounts a where a.user_id = p_user_id), 'connect') = 'connect'
    into v_card;

  -- New figures come from i (the row as it is once locked), never from s, so a row changed
  -- under the lock is priced from its latest values. A round idea's over_budget is re-judged
  -- the way the idea run judges it: the buyer's whole charge (card) or the total (wallet)
  -- against the round's budget. A Gift ideas idea was judged against the next occasion's
  -- budget, which isn't saved, so it keeps its flag until the next run.
  update concierge.gift_ideas i
     set est_tax_cents = concierge.tax_cents(i.price_cents, p_rate_bps),
         goods_cents = i.price_cents + i.est_shipping_cents + concierge.tax_cents(i.price_cents, p_rate_bps),
         est_total_cents = i.price_cents + i.est_shipping_cents + concierge.tax_cents(i.price_cents, p_rate_bps)  -- New.
                           + i.est_total_cents - coalesce(i.goods_cents, i.price_cents + i.est_shipping_cents + i.est_tax_cents), -- New.
         over_budget = case
           when i.round_id is null then i.over_budget
           else coalesce(
             case when v_card
                  then concierge.card_charge_cents(i.price_cents + i.est_shipping_cents + concierge.tax_cents(i.price_cents, p_rate_bps),
                                                   v_margin, v_zinc_fee, v_card_bps, v_card_fixed)
                  else i.price_cents + i.est_shipping_cents + concierge.tax_cents(i.price_cents, p_rate_bps)            -- New.
                       + i.est_total_cents - coalesce(i.goods_cents, i.price_cents + i.est_shipping_cents + i.est_tax_cents) end -- New.
               > s.budget_cents,
             false)
         end
    from (select g.id, r.budget_cents
            from concierge.gift_ideas g
            left join concierge.gift_rounds r on r.id = g.round_id
           where g.user_id = p_user_id
             and g.status = 'proposed'
             and (g.person_id = p_person_id or r.person_id = p_person_id)
             and (g.round_id is null or r.status in ('generating', 'awaiting_approval', 'needs_attention', 'ordered'))) s
   where i.id = s.id
     and i.user_id = p_user_id
     and i.status = 'proposed'
     and i.est_tax_cents is distinct from concierge.tax_cents(i.price_cents, p_rate_bps);

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
