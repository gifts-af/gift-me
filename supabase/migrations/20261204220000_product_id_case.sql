-- A product is the same product however its id and store are written, as the app reads it.
-- An ASIN saved in lower case is the same ASIN, and a store is the same with or without
-- "www." and ".com": an AI idea may save "walmart.com", a round idea "walmart" and a list or
-- direct buy "Walmart". Before this, product_given missed such a product already on its way
-- (a double buy), and buy_direct_gift refused such an AI idea or saved gift as changed.
--
--   1. store_key, new: one store name for every comparison (below).
--   2. product_given compares the product id case-blind and the store by store_key. Its three
--      callers follow: buy_direct_gift, buy_list_gift and the round approval
--      (approve_round_orders), so an approval can't re-buy a product already bought directly.
--   3. buy_direct_gift checks the product bought against its AI idea or saved gift the same
--      way, and its on_list backstop reads an Amazon quote by store_key too, so an
--      "amazon.com" quote still passes its ASIN. Today's quote against its own check stays
--      exact: both come from the app's lookup.
--
-- Product ids are case-blind on the assumption that no store Zinc orders from (Amazon ASINs,
-- Walmart item ids) has two products whose ids differ only in case. If one ever did, the
-- second would be refused as already_bought: it fails safe, never a double buy.
--
-- product_given and buy_direct_gift are copied from their latest definitions in
-- 20261204190000_direct_buy.sql; only the lines marked New differ. Same signatures, so
-- create or replace keeps their grants (product_given nobody's, buy_direct_gift the
-- server's). Expand-only (E7): functions only, no table change. Off switches as before:
-- direct_buy_enabled, and list_buy_enabled covers it too.

-- ─── store_key: a store's name for comparing ──────────────────────────────────
-- Lower case, a leading "www." and a trailing ".com" dropped; none is Amazon (as
-- excluded_offers reads an idea saved without a store). "Walmart", "walmart.com" and
-- "www.walmart.com" are all "walmart". The app compares stores the same way.
create function concierge.store_key(p_retailer text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select regexp_replace(lower(coalesce(p_retailer, 'amazon')), '^www\.|\.com$', '', 'g');
$$;
-- Read only inside the buy functions, which run as their owner.
revoke all on function concierge.store_key(text) from public, anon, authenticated;

-- ─── product_given: already_bought's product key ──────────────────────────────
-- The same store (by store_key) and product id (case-blind) on one of this buyer's orders
-- for this person, however it was bought (a round pick, a list buy or a direct buy), that is
-- either still in progress (given, order_is_given, and not delivered yet) or given for
-- p_round_id itself, the same occasion in the same year, delivered included. A product
-- delivered for another occasion, or in an earlier year, can be bought again (owner,
-- 2026-12-04). AI ideas still never suggest a given product (excluded_offers, unchanged).
create or replace function concierge.product_given(p_user_id uuid, p_person_id uuid, p_round_id uuid, p_retailer text,
                                        p_product_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from concierge.orders o
      join concierge.gift_rounds r on r.id = o.round_id
      join concierge.gift_ideas i on i.id = o.idea_id
     where o.user_id = p_user_id and r.person_id = p_person_id
       and lower(i.retailer_product_id) = lower(p_product_id) -- New.
       and concierge.store_key(i.retailer) = concierge.store_key(p_retailer) -- New.
       and concierge.order_is_given(o.status, o.resolved)
       and (o.status <> 'delivered' or o.round_id = p_round_id));
$$;

-- ─── buy_direct_gift: Buy now's one transaction for an AI idea or a saved gift ─
-- As buy_list_gift, with a source in place of a list gift. p_idea: today's quote for the
-- gift, as save_ideas takes an idea. p_order: an approve_round element without idea_id.
-- p_round: planRoundStart's dates for the occasion. Returns {"round_id", "lock",
-- "order_id"}; the app places the order under that lease and gives it back.
-- Refusals, each raised as P0001 'buy_direct_gift: <code>': off, check, unsupported,
-- changed, not_yours, gone, on_list, bad_dates, busy, arrived, closed, generating, wallet,
-- past_ship_by, already_bought, price_changed, and the approval's own (replaced,
-- address_changed, fees_changed, connect_off, no_card).
-- Locks: the check, then the round, then the account.
create or replace function concierge.buy_direct_gift(p_user_id uuid, p_person_id uuid, p_occasion_id uuid, p_source text,
                                          p_source_id uuid, p_check_id uuid, p_idea jsonb, p_order jsonb, p_round jsonb,
                                          p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c concierge.list_buy_checks;
  v_minutes integer := concierge.setting_int('list_buy_check_minutes');
  q concierge.gift_ideas := jsonb_populate_record(null::concierge.gift_ideas, p_idea);
  v_owner uuid;
  v_person uuid;
  v_src_retailer text;
  v_src_product text;
  v_round uuid;
  v_lock timestamptz;
  v_idea concierge.gift_ideas;
  v_order concierge.orders;
  v_code text;
begin
  -- Its own switch, and the list buy's, which covers every Buy.
  if concierge.setting_int('list_buy_enabled') is distinct from 1
     or concierge.setting_int('direct_buy_enabled') is distinct from 1 then
    raise exception 'buy_direct_gift: off' using errcode = 'P0001';
  end if;
  if v_minutes is null then
    raise exception 'list_buy_check_minutes is missing' using errcode = '22023';
  end if;

  -- The check Buy now just used (use_direct_buy_check), for this buyer and gift, not yet
  -- bought with or reissued. M and the product come from it, never from the app.
  select * into c from concierge.list_buy_checks where id = p_check_id for update;
  if not found or p_source not in ('idea', 'saved') or c.user_id is distinct from p_user_id
     or c.source is distinct from p_source or c.source_id is distinct from p_source_id
     or c.used_at is null or c.used_at < now() - make_interval(mins => v_minutes) or c.shown_max_cents is null
     or c.bought_at is not null or c.reissued_at is not null then
    raise exception 'buy_direct_gift: check' using errcode = 'P0001';
  end if;
  -- Priced live only, at Buy and at Buy now: a store Zinc can only check gives no product
  -- id, its price would be one nobody looked up, and the product id is the only key against
  -- buying the same gift twice (T111, owner decision A).
  if q.retailer_product_id is null or c.retailer_product_id is null then
    raise exception 'buy_direct_gift: unsupported' using errcode = 'P0001';
  end if;
  -- Today's quote must be for the product the Buy page showed: the same store and product id.
  if q.retailer is distinct from c.retailer or q.retailer_product_id is distinct from c.retailer_product_id then
    raise exception 'buy_direct_gift: changed' using errcode = 'P0001';
  end if;

  -- The buyer's own person and one of that person's occasions, switched on.
  perform 1 from public.people p where p.id = p_person_id and p.user_id = p_user_id and p.deleted_at is null;
  if not found then
    raise exception 'buy_direct_gift: not_yours' using errcode = 'P0001';
  end if;
  perform 1 from concierge.occasions
   where id = p_occasion_id and person_id = p_person_id and user_id = p_user_id and enabled and deleted_at is null;
  if not found then
    raise exception 'buy_direct_gift: not_yours' using errcode = 'P0001';
  end if;
  -- The gift is still there, and is this buyer's for this person: an AI idea on Gift ideas
  -- (no round: a round's ideas go through the round approval; still on offer, not rejected),
  -- or a saved gift. An idea run replaces the AI ideas, and a saved gift can be removed,
  -- between Buy and Buy now.
  if p_source = 'idea' then
    select i.user_id, i.person_id, i.retailer, i.retailer_product_id into v_owner, v_person, v_src_retailer, v_src_product
      from concierge.gift_ideas i
     where i.id = p_source_id and i.round_id is null and i.source = 'generated' and i.status = 'proposed';
  else
    select g.user_id, g.person_id, null, g.retailer_product_id into v_owner, v_person, v_src_retailer, v_src_product
      from concierge.saved_gifts g where g.id = p_source_id;
  end if;
  if not found then
    raise exception 'buy_direct_gift: gone' using errcode = 'P0001';
  end if;
  if v_owner is distinct from p_user_id or v_person is distinct from p_person_id then
    raise exception 'buy_direct_gift: not_yours' using errcode = 'P0001';
  end if;
  -- And the product bought is that gift: an AI idea's own store (by store_key; one saved
  -- without a store is Amazon's) and product id; a saved gift's product id when it has one
  -- (a saved gift keeps no store, and one saved without an ASIN takes it from its link).
  -- Product ids are case-blind, as product_given reads them.
  if (p_source = 'idea'
      and (lower(v_src_product) is distinct from lower(q.retailer_product_id) -- New.
           or concierge.store_key(v_src_retailer) <> concierge.store_key(q.retailer))) -- New.
     or (p_source = 'saved' and v_src_product is not null
         and lower(v_src_product) is distinct from lower(q.retailer_product_id)) then -- New.
    raise exception 'buy_direct_gift: changed' using errcode = 'P0001';
  end if;
  -- A gift on the list the person is linked to is bought as that list gift, so it's claimed
  -- (the app turns it into the list buy; this is the backstop, read through lists, T19).
  if lists.shared_item_matching(p_person_id, q.product_url,
                                case when concierge.store_key(q.retailer) = 'amazon' then q.retailer_product_id end) -- New.
       is not null then
    raise exception 'buy_direct_gift: on_list' using errcode = 'P0001';
  end if;

  -- The dates, this year's round, its locks and refusals, and the lease.
  begin
    select l.round_id, l.lock into v_round, v_lock
      from concierge.list_buy_round(p_user_id, p_person_id, p_occasion_id, p_round, p_now) l;
  exception when sqlstate 'P0001' then
    if sqlerrm not like 'list_buy_round: %' then
      raise;
    end if;
    raise exception 'buy_direct_gift: %', substr(sqlerrm, length('list_buy_round: ') + 1) using errcode = 'P0001';
  end;

  -- The same product bought for this person, in progress or given for this round, however it
  -- was bought: two tabs, or the same product from Gift ideas and Saved gifts. The account lock
  -- list_buy_round took makes two buys for different occasions take turns, so the second
  -- sees the first.
  if concierge.product_given(p_user_id, p_person_id, v_round, q.retailer, q.retailer_product_id) then
    raise exception 'buy_direct_gift: already_bought' using errcode = 'P0001';
  end if;

  -- A new direct idea on the round, from today's quote: no list gift, no reason.
  insert into concierge.gift_ideas (
    user_id, person_id, round_id, source, list_item_id, image_url, status, title, retailer, product_url,
    retailer_product_id, offer_id, seller_name, first_party, price_cents, est_shipping_cents, est_tax_cents,
    est_total_cents, handling_days_max, delivery_days_min, delivery_days_max, arrive_by, reason, over_budget, rank,
    goods_cents)
  values (
    p_user_id, p_person_id, v_round, 'direct', null, q.image_url, 'proposed', q.title, q.retailer, q.product_url,
    q.retailer_product_id, q.offer_id, q.seller_name, q.first_party, q.price_cents, coalesce(q.est_shipping_cents, 0),
    coalesce(q.est_tax_cents, 0), q.est_total_cents, q.handling_days_max, q.delivery_days_min, q.delivery_days_max,
    q.arrive_by, null, coalesce(q.over_budget, false),
    (select coalesce(max(i.rank), 0) + 1 from concierge.gift_ideas i where i.round_id = v_round),
    q.goods_cents)
  returning * into v_idea;

  -- The approval's own refusals come back as this function's codes, as buy_list_gift's.
  begin
    select * into v_order
      from concierge.approve_round_orders(v_round, p_user_id, v_lock,
                                          jsonb_build_array(p_order || jsonb_build_object('idea_id', v_idea.id)), true);
  exception when sqlstate 'P0001' then
    v_code := case
      when sqlerrm in ('approve_round: claimed', 'approve_round: not_shared', 'approve_round: already_bought',
                       'approve_round: replaced', 'approve_round: fees_changed', 'approve_round: connect_off',
                       'approve_round: no_card')
        then substr(sqlerrm, length('approve_round: ') + 1)
      when sqlerrm = 'approve_round: address changed' then 'address_changed'
      when sqlerrm = 'approve_round: lease not held' then 'busy'
      when sqlerrm = 'approve_round: past the ship-by deadline' then 'past_ship_by'
      when sqlerrm like 'approve_round: round is %' then 'closed'
    end;
    if v_code is null then
      raise;
    end if;
    raise exception 'buy_direct_gift: %', v_code using errcode = 'P0001';
  end;

  -- Never more than the Buy page showed.
  if v_order.max_charge_cents is null or v_order.max_charge_cents > c.shown_max_cents then
    raise exception 'buy_direct_gift: price_changed' using errcode = 'P0001';
  end if;

  update concierge.list_buy_checks set bought_at = now() where id = c.id;
  return jsonb_build_object('round_id', v_round, 'lock', v_lock, 'order_id', v_order.id);
end;
$$;
