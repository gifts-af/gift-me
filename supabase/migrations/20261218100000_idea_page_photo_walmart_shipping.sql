-- AI idea photos come free from the store's page before Zinc is paid for one, and Walmart's
-- "free" shipping below its minimum is estimated like Amazon's (T125).
--
-- Data only: three new settings. A missing row reads as 0 in code (off: no page read, no Walmart
-- estimate), the behaviour before this migration, so a deploy that lands first still works (E7).
--
-- idea_page_photo_timeout_ms: how long one store page read may take, inside the photos' one Zinc
-- timeout (idea_zinc_timeout_ms): Zinc's paid call, when still needed, gets what's left of it.
-- walmart_free_shipping_from_cents / walmart_shipping_estimate_cents: Walmart.com ships free on
-- orders of $35 or more and, as far as we know, charges $6.99 below that (its help pages refuse
-- scripted reads, so it wasn't re-checked on 2026-12-07); the same shape as Amazon's pair.

insert into concierge.app_settings (key, value, description) values
  ('idea_page_photo_timeout_ms', '5000', 'Most time (ms) an idea run waits for a product''s store page when reading its photo for free, before paying Zinc for one. Shares the photos'' one idea_zinc_timeout_ms window. 0 turns the page read off.'),
  ('walmart_free_shipping_from_cents', '3500', 'Below this item price, a Walmart offer''s free shipping isn''t believed and walmart_shipping_estimate_cents is counted instead. 0 always takes Zinc''s word.'),
  ('walmart_shipping_estimate_cents', '699', 'The shipping counted for a Walmart offer quoted free below walmart_free_shipping_from_cents.')
on conflict (key) do nothing;
