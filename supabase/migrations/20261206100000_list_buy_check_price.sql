-- The Buy sheet's price check keeps the price it showed, so the sheet can re-price it at
-- another ship-to without a new paid lookup (T80), and re-save its "never more than" (M)
-- for that ship-to, the server still holding what was shown (T104).
--
-- 1. list_buy_checks gains price_cents and shipping_cents: the item price and shipping Buy
--    showed. Set once, with shown_max_cents.
-- 2. show_list_buy_check gains p_price_cents and p_shipping_cents, both defaulting to null.
--    The app merged before this migration calls it with its six named arguments; PostgREST
--    matches by name, so that call keeps working on the new form and saves no price. The
--    old six-argument form is dropped rather than left beside it, where the same call would
--    be ambiguous.
-- 3. reshow_list_buy_check re-saves M on the buyer's own fresh, shown, unused check for the
--    same gift, once it has a price, never more than list_buy_reshow_max_increase_pct above
--    the first M shown (first_shown_max_cents, kept by show_list_buy_check), so a faulty
--    caller can't raise the cap far past what the buyer first saw (T18, B-5). Showing the
--    first figures again after a re-show is still fine and keeps the re-shown M. Nothing
--    calls it until the app that quotes ships.
--
-- Expand-only (E7): three nullable columns, a setting, a function with two more defaulted
-- arguments, and a new function. Today's app runs unchanged on it.

alter table concierge.list_buy_checks
  add column price_cents integer check (price_cents >= 0),
  add column shipping_cents integer check (shipping_cents >= 0),
  add column first_shown_max_cents integer check (first_shown_max_cents > 0);
comment on column concierge.list_buy_checks.price_cents is
  'The item price the Buy page showed, before shipping and tax. Set once, with shown_max_cents.';
comment on column concierge.list_buy_checks.shipping_cents is
  'The shipping the Buy page showed. Set once, with shown_max_cents.';
comment on column concierge.list_buy_checks.first_shown_max_cents is
  'The never more than the Buy page first showed. Set once; a re-show for another ship-to (reshow_list_buy_check) changes shown_max_cents, never this, and stays within list_buy_reshow_max_increase_pct of it.';

-- 15% covers a gift first priced untaxed (an untaxed state, or the flat rate's gap) re-shown
-- at the highest state rate plus the estimate buffer, fees included.
insert into concierge.app_settings (key, value, description) values
  ('list_buy_reshow_max_increase_pct', '15', 'Most a Buy sheet re-show for another ship-to may raise the never more than above the one first shown, in percent. A larger one is refused.')
on conflict (key) do nothing;

-- ─── show_list_buy_check: with the price ─────────────────────────────────────
-- As 20261202190000_list_buy_link.sql; only the lines marked New differ.
drop function concierge.show_list_buy_check(uuid, uuid, integer, text, text, text);
create function concierge.show_list_buy_check(p_user_id uuid, p_check_id uuid, p_shown_max_cents integer,
                                              p_retailer text, p_retailer_product_id text,
                                              p_product_url text default null,
                                              p_price_cents integer default null, -- New.
                                              p_shipping_cents integer default null) -- New.
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c concierge.list_buy_checks;
  v_minutes integer := concierge.setting_int('list_buy_check_minutes');
begin
  if v_minutes is null then
    raise exception 'list_buy_check_minutes is missing' using errcode = '22023';
  end if;
  select * into c from concierge.list_buy_checks where id = p_check_id for update;
  if not found or c.user_id is distinct from p_user_id or c.used_at is not null
     or c.created_at < now() - make_interval(mins => v_minutes)
     or p_shown_max_cents is null or p_shown_max_cents <= 0 then
    raise exception 'show_list_buy_check: check' using errcode = 'P0001';
  end if;
  if c.shown_max_cents is null then
    update concierge.list_buy_checks
       set shown_max_cents = p_shown_max_cents, retailer = p_retailer, retailer_product_id = p_retailer_product_id,
           product_url = p_product_url,
           price_cents = p_price_cents, shipping_cents = p_shipping_cents, -- New.
           first_shown_max_cents = p_shown_max_cents -- New.
     where id = c.id;
  -- New: a repeat show compares the first M, so it still matches after a re-show and changes nothing.
  elsif coalesce(c.first_shown_max_cents, c.shown_max_cents) <> p_shown_max_cents
        or c.retailer is distinct from p_retailer
        or c.retailer_product_id is distinct from p_retailer_product_id
        or c.product_url is distinct from p_product_url
        or c.price_cents is distinct from p_price_cents -- New.
        or c.shipping_cents is distinct from p_shipping_cents then -- New.
    raise exception 'show_list_buy_check: check' using errcode = 'P0001';
  end if;
end;
$$;
revoke all on function concierge.show_list_buy_check(uuid, uuid, integer, text, text, text, integer, integer)
  from public, anon, authenticated;
grant execute on function concierge.show_list_buy_check(uuid, uuid, integer, text, text, text, integer, integer)
  to service_role;

-- ─── reshow_list_buy_check: M for another ship-to ─────────────────────────────
-- Re-saves the M the Buy page shows after the buyer picked another ship-to. Refused as
-- `check` unless the check is this buyer's, for this gift (a list check by its list gift,
-- a direct one by its source and id, as use_list_buy_check and use_direct_buy_check match
-- them), not yet used by Buy now (so never after the purchase), within
-- list_buy_check_minutes, already shown with a price, and the new M is above 0. Refused as
-- `too_high` when the new M is more than list_buy_reshow_max_increase_pct above the first
-- one shown, however many re-shows came before. A refusal changes nothing.
create function concierge.reshow_list_buy_check(p_user_id uuid, p_check_id uuid, p_source text, p_source_id uuid,
                                                p_shown_max_cents integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c concierge.list_buy_checks;
  v_minutes integer := concierge.setting_int('list_buy_check_minutes');
  v_increase_pct integer := concierge.setting_int('list_buy_reshow_max_increase_pct');
begin
  if v_minutes is null or v_increase_pct is null then
    raise exception 'list_buy_check_minutes or list_buy_reshow_max_increase_pct is missing' using errcode = '22023';
  end if;
  select * into c from concierge.list_buy_checks where id = p_check_id for update;
  if not found or c.user_id is distinct from p_user_id
     or p_source is null or p_source_id is null
     or (p_source = 'list' and (c.source <> 'list' or c.list_item_id is distinct from p_source_id))
     or (p_source <> 'list' and (c.source = 'list' or c.source is distinct from p_source
                                 or c.source_id is distinct from p_source_id))
     or c.used_at is not null
     or c.created_at < now() - make_interval(mins => v_minutes)
     or c.shown_max_cents is null or c.price_cents is null or c.first_shown_max_cents is null
     or p_shown_max_cents is null or p_shown_max_cents <= 0 then
    raise exception 'reshow_list_buy_check: check' using errcode = 'P0001';
  end if;
  -- In whole cents: p * 100 > first * (100 + pct), so 5800 at 15% allows up to 6670.
  if p_shown_max_cents::bigint * 100 > c.first_shown_max_cents::bigint * (100 + v_increase_pct) then
    raise exception 'reshow_list_buy_check: too_high' using errcode = 'P0001';
  end if;
  update concierge.list_buy_checks set shown_max_cents = p_shown_max_cents where id = c.id;
end;
$$;
revoke all on function concierge.reshow_list_buy_check(uuid, uuid, text, uuid, integer) from public, anon, authenticated;
grant execute on function concierge.reshow_list_buy_check(uuid, uuid, text, uuid, integer) to service_role;
