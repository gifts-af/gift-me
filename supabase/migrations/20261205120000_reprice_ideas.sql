-- Re-price a person's open ideas at a tax rate, after their address is saved. Expand-only (E7):
-- a new function that nothing calls yet, so today's code runs unchanged against it.
--
-- The caller works out the rate (tax_rate_bps for the person's address); this reads no address.
-- Only `proposed` ideas move, on Gift ideas or in an open round, in ONE update: an approval that
-- marks an idea selected while this waits on its row lock wins, because Postgres re-checks the
-- status filter on the locked row and skips it. A selected idea's totals feed its order's cap
-- re-check at placing, so they must never change under it.

create function concierge.reprice_person_ideas(p_user_id uuid, p_person_id uuid, p_rate_bps integer)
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
         est_total_cents = i.est_total_cents - i.est_tax_cents + concierge.tax_cents(i.price_cents, p_rate_bps),
         over_budget = case
           when i.round_id is null then i.over_budget
           else coalesce(
             case when v_card
                  then concierge.card_charge_cents(i.price_cents + i.est_shipping_cents + concierge.tax_cents(i.price_cents, p_rate_bps),
                                                   v_margin, v_zinc_fee, v_card_bps, v_card_fixed)
                  else i.est_total_cents - i.est_tax_cents + concierge.tax_cents(i.price_cents, p_rate_bps) end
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

comment on function concierge.reprice_person_ideas(uuid, uuid, integer) is
  'Re-prices a buyer''s proposed ideas for one person at a tax rate (basis points), in one update. Returns how many changed.';

revoke execute on function concierge.reprice_person_ideas(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function concierge.reprice_person_ideas(uuid, uuid, integer) to service_role;
