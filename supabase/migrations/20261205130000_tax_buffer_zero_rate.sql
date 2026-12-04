-- A state with no sales tax (a 0 rate in sales_tax_rates: Oregon, Delaware, Montana, New
-- Hampshire) estimates no tax: the safety buffer goes only on a nonzero state rate (owner,
-- 2026-12-04). Alaska, with local taxes only, has a nonzero average and keeps the buffer.
-- tax_rate_bps is copied whole from 20261205100000_sales_tax_rates.sql; the changed line is
-- marked -- New. Nothing calls it yet, so this is still expand-only (E7).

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
  if v_enabled is null or v_flat_pct is null or v_tolerance is null or v_buffer is null then
    raise exception 'tax_rate_bps: missing setting' using errcode = 'P0001';
  end if;
  if v_flat_pct < 0 or v_tolerance < 0 or v_buffer < 0 then
    raise exception 'tax_rate_bps: bad setting' using errcode = 'P0001';
  end if;

  if v_enabled = 1 and p_state is not null then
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
    return query select v_state + case when v_state = 0 then 0 else v_buffer end, 'state'::text; -- New.
  end if;
end;
$$;

update concierge.app_settings
   set description = 'Basis points added to a state''s rate from sales_tax_rates, never to a learned or the flat rate, nor to a state with no sales tax (rate 0), so a ZIP whose local tax runs above its state''s average still fits the order''s price limit. 0 gives the plain state rate.'
 where key = 'tax_estimate_buffer_bps';
