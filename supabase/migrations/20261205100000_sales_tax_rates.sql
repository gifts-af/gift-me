-- Estimate tax from the address (T23, T42, T51). Expand-only (E7): a new table, three settings
-- and two functions that nothing calls yet, so today's code runs unchanged against it.
--
-- The rate for an address, best first: the buyer's own last order to that state and ZIP
-- (learned), else the state's average combined rate from sales_tax_rates plus a safety
-- buffer, else the flat idea_tax_estimate_pct when there's no address.

-- ─── sales_tax_rates ────────────────────────────────────────────────────────
-- One row per state and DC: the average combined state and local rate, in basis points
-- (820 = 8.20%). Refreshed by a data-only migration when the source publishes; an urgent
-- fix is an update, no deploy needed.

create table concierge.sales_tax_rates (
  state_code text primary key check (state_code in (
    'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS',
    'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC',
    'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY'
  )),
  combined_rate_bps integer not null check (combined_rate_bps between 0 and 2000),
  source text not null,
  effective_on date not null,
  updated_at timestamptz not null default now()
);

comment on table concierge.sales_tax_rates is
  'Each state''s average combined sales tax rate, for estimating a gift''s tax from its address. Server only.';
comment on column concierge.sales_tax_rates.combined_rate_bps is 'Average state plus local rate, in basis points (820 = 8.20%).';
comment on column concierge.sales_tax_rates.source is 'Where the rate comes from, e.g. "Tax Foundation, midyear 2026".';
comment on column concierge.sales_tax_rates.effective_on is 'The date the published rates are as of.';

create trigger set_updated_at before update on concierge.sales_tax_rates
  for each row execute function public.set_updated_at();

-- RLS on with no policies, and no grants beyond the service role, like app_settings.
alter table concierge.sales_tax_rates enable row level security;
revoke all on concierge.sales_tax_rates from public, anon, authenticated;
grant all on concierge.sales_tax_rates to service_role;

-- Tax Foundation, "State and Local Sales Tax Rates, Midyear 2026", rates as of 2026-07-01.
insert into concierge.sales_tax_rates (state_code, combined_rate_bps, source, effective_on)
select v.code, v.bps, 'Tax Foundation, midyear 2026', date '2026-07-01'
from (values
  ('AL', 946), ('AK', 182), ('AZ', 854), ('AR', 948), ('CA', 903), ('CO', 789), ('CT', 635), ('DE', 0),
  ('DC', 600), ('FL', 698), ('GA', 756), ('HI', 450), ('ID', 603), ('IL', 898), ('IN', 700), ('IA', 694),
  ('KS', 871), ('KY', 600), ('LA', 1013), ('ME', 550), ('MD', 600), ('MA', 625), ('MI', 600), ('MN', 814),
  ('MS', 706), ('MO', 844), ('MT', 0), ('NE', 698), ('NV', 824), ('NH', 0), ('NJ', 660), ('NM', 768),
  ('NY', 854), ('NC', 710), ('ND', 709), ('OH', 729), ('OK', 906), ('OR', 0), ('PA', 634), ('RI', 700),
  ('SC', 749), ('SD', 611), ('TN', 961), ('TX', 820), ('UT', 742), ('VT', 643), ('VA', 577), ('WA', 957),
  ('WV', 660), ('WI', 572), ('WY', 539)
) as v(code, bps)
on conflict (state_code) do nothing;

-- ─── Settings (T23) ─────────────────────────────────────────────────────────

insert into concierge.app_settings (key, value, description) values
  ('tax_by_address_enabled', '1', '1 estimates tax from the address: the buyer''s last order to that ZIP, else the state''s rate in sales_tax_rates plus tax_estimate_buffer_bps. 0 uses idea_tax_estimate_pct everywhere and re-prices nothing.'),
  ('tax_learned_tolerance_bps', '300', 'A rate learned from a past order is used only within this many basis points of the state''s rate in sales_tax_rates (before the buffer); otherwise the state rate is used.'),
  ('tax_estimate_buffer_bps', '100', 'Basis points added to a state''s rate from sales_tax_rates, never to a learned or the flat rate, so a ZIP whose local tax runs above its state''s average still fits the order''s price limit. 0 gives the plain state rate.')
on conflict (key) do nothing;

-- ─── tax_cents: the tax on a price at a rate ────────────────────────────────
-- Integer maths, halves rounded up; the same as taxCentsAt in packages/core.

create function concierge.tax_cents(p_price_cents integer, p_rate_bps integer)
returns integer
language sql
immutable
security invoker
set search_path = ''
as $$
  select ((p_price_cents::bigint * p_rate_bps + 5000) / 10000)::integer;
$$;

revoke execute on function concierge.tax_cents(integer, integer) from public, anon, authenticated;
grant execute on function concierge.tax_cents(integer, integer) to service_role;

-- ─── tax_rate_bps: the rate for an address ──────────────────────────────────
-- p_owner_id is set only for a list owner's shared address (T61, D38). An order to a shared
-- address teaches a rate only for that same owner's shared address, and any other address
-- learns only from orders not to a shared address, so nobody can find a list owner's ZIP by
-- typing ZIPs and watching totals. The buffer goes on the state rate only: a learned rate is
-- what the store really charged, and the flat rate is the no-address fallback.

create function concierge.tax_rate_bps(p_user_id uuid, p_state text, p_zip text, p_owner_id uuid)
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
    return query select v_state + v_buffer, 'state'::text;
  end if;
end;
$$;

revoke execute on function concierge.tax_rate_bps(uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function concierge.tax_rate_bps(uuid, text, text, uuid) to service_role;
