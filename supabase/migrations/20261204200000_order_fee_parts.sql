-- A card order keeps the two parts of our margin it was charged with: AI suggestions and hosting
-- (fee_part_ai_cents and fee_part_running_cents at approval). The receipt shows these, never
-- today's settings, so a fee change can't rewrite what a past order says it paid for. Null when
-- the parts aren't known; the receipt then shows the fee as one line.
alter table concierge.orders
  add column fee_part_ai_cents integer check (fee_part_ai_cents >= 0),
  add column fee_part_running_cents integer check (fee_part_running_cents >= 0),
  add constraint orders_fee_parts_make_margin check (
    (fee_part_ai_cents is null and fee_part_running_cents is null)
    or (fee_part_ai_cents is not null and fee_part_running_cents is not null
        and fee_part_ai_cents + fee_part_running_cents = margin_cents));
comment on column concierge.orders.fee_part_ai_cents is
  'Card orders: the AI suggestions part of margin_cents, as charged. Null when not known. Server only.';
comment on column concierge.orders.fee_part_running_cents is
  'Card orders: the hosting part of margin_cents, as charged. Null when not known. Server only.';

-- Written on insert by any path (approve, list buy, retry), from the settings the margin was just
-- checked against (check_card_order refuses a margin that isn't today's sum). When the settings no
-- longer add up to the order's margin, the parts aren't known and stay null rather than guessed.
create function concierge.set_order_fee_parts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ai integer := concierge.setting_int('fee_part_ai_cents');
  v_running integer := concierge.setting_int('fee_part_running_cents');
begin
  if new.margin_cents is not null and new.fee_part_ai_cents is null and new.fee_part_running_cents is null
     and v_ai + v_running = new.margin_cents then
    new.fee_part_ai_cents := v_ai;
    new.fee_part_running_cents := v_running;
  end if;
  return new;
end;
$$;
revoke all on function concierge.set_order_fee_parts() from public, anon, authenticated;
create trigger set_order_fee_parts before insert on concierge.orders
  for each row execute function concierge.set_order_fee_parts();

-- Earlier card orders: until the owner changed the parts by hand on 2026-12-04 at 11:19 UTC, they
-- had only ever been 65 + 35 cents (20261130120000_card_payments), so an order made before then
-- with a 100-cent margin was charged exactly those. Anything else stays unknown.
update concierge.orders
   set fee_part_ai_cents = 65, fee_part_running_cents = 35
 where funding_mode = 'connect' and margin_cents = 100 and fee_part_ai_cents is null
   and created_at < '2026-12-04 11:19:00+00';
