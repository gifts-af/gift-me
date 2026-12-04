-- The GiftsAF fee's own parts drop (owner, 2026-12-04, already set by hand on prod): AI
-- suggestions 65 -> 25 cents, now covering every AI and store-lookup cost, and running the
-- service 35 -> 20 cents, now named hosting (the website's servers). Data only, and only from the
-- shipped values (value is jsonb), so a value set by hand is left alone.
update concierge.app_settings set value = '25'
 where key = 'fee_part_ai_cents' and value = '65'::jsonb;
update concierge.app_settings set value = '20'
 where key = 'fee_part_running_cents' and value = '35'::jsonb;

update concierge.app_settings
   set description = 'Our margin per card order, part 1: AI suggestions and store lookups, in cents (planning 61). The margin sent to Zinc is this plus fee_part_running_cents.'
 where key = 'fee_part_ai_cents';
update concierge.app_settings
   set description = 'Our margin per card order, part 2: hosting, the website''s servers, in cents (planning 61).'
 where key = 'fee_part_running_cents';
