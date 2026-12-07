-- An AI idea Amazon doesn't carry under its brand is searched once at Walmart (T124).
--
-- Until now an idea run looked each AI candidate up only in Zinc's Amazon search, and a candidate
-- with no hit naming the brand was dropped as not_found. Now, with this setting on, such a
-- candidate gets one Walmart search; a hit naming the brand is priced through Walmart's offers and
-- judged like an Amazon find. Each call is zinc_lookup_cents inside idea_run_max_cents, as before.
--
-- Data only: one new setting and one raised default. 0 turns the fallback off (the off switch, E7); a missing row reads as off.
-- A top-up's candidate can now make three Zinc calls in a row (Amazon's search, Walmart's, offers),
-- so idea_topup_min_ms grows by one Zinc timeout, from 90 s to 105 s, where it is still the default.

insert into concierge.app_settings (key, value, description) values
  ('idea_walmart_fallback_enabled', '1', 'When Amazon has no search hit naming an AI idea''s brand, search Walmart once and price its hit through Walmart''s offers (two more Zinc lookups, plus a photo lookup for a find, only for ideas that would otherwise be dropped). 0 turns it off.')
on conflict (key) do nothing;

update concierge.app_settings set value = '105000' where key = 'idea_topup_min_ms' and value = '90000'::jsonb;

update concierge.app_settings
set description = 'A top-up starts only with at least this long left before the run must rank and fetch photos, in milliseconds: room for a brainstorm and its three lookups in a row (Amazon''s search, Walmart''s, offers) at idea_ai_timeout_ms and idea_zinc_timeout_ms.'
where key = 'idea_topup_min_ms';
