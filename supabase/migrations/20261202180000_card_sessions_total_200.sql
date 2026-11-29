-- Everyone's daily visits to Stripe's card page go from 50 to 200 (owner decision, 2026-11-29,
-- T103): 50 could be used up by a busy launch day of real sign-ups, which would stop everyone
-- saving a card until midnight UTC. One account's cap stays 5, and reaching the total still alerts.
-- Data only, and only from the shipped 50 (value is jsonb), so a value set by hand is left alone.
update concierge.app_settings set value = '200'
 where key = 'card_sessions_per_day_total' and value = '50'::jsonb;
