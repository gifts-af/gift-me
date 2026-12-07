-- An AI idea Amazon doesn't carry under its brand is searched once at Walmart (T124).
--
-- Until now an idea run looked each AI candidate up only in Zinc's Amazon search, and a candidate
-- with no hit naming the brand was dropped as not_found. Now, with this setting on, such a
-- candidate gets one Walmart search; a hit naming the brand is priced through Walmart's offers and
-- judged like an Amazon find. Each call is zinc_lookup_cents inside idea_run_max_cents, as before.
--
-- Data only: one setting. 0 turns the fallback off (the off switch, E7); a missing row reads as off.

insert into concierge.app_settings (key, value, description) values
  ('idea_walmart_fallback_enabled', '1', 'When Amazon has no search hit naming an AI idea''s brand, search Walmart once and price its hit through Walmart''s offers (two more Zinc lookups, only for ideas that would otherwise be dropped). 0 turns it off.')
on conflict (key) do nothing;
