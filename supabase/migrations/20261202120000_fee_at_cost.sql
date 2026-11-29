-- The fee is explained as "At cost, shared by everyone" everywhere. Data only: the
-- pill under the Buy page's fee breakdown reads this row, so no schema changes.
update concierge.app_settings
set value = '"At cost, shared by everyone"'
where key = 'fee_pricing_note';
