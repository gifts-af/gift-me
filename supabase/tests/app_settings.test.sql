-- App-wide settings (T23): seeded by migration, readable by the server only.
begin;
\ir _helpers.psql
select plan(8);

select tests.create_user('a@example.com') as a \gset

select tests.act_as(:'a');
select throws_ok('select * from concierge.app_settings', '42501', null, 'signed-in users cannot read app settings');
select throws_ok(
  $q$update concierge.app_settings set value = '0' where key = 'zinc_order_fee_cents'$q$,
  '42501', null, 'signed-in users cannot change app settings'
);

select tests.act_as_anon();
select throws_ok('select * from concierge.app_settings', '42501', null, 'anon cannot read app settings');

-- The server (service role) reads them.
select tests.reset_role();
set local role service_role;
select is(
  (select value from concierge.app_settings where key = 'zinc_order_fee_cents'),
  '100'::jsonb,
  'the Zinc order fee is seeded at 100 cents'
);
select set_eq(
  'select key from concierge.app_settings',
  array[
    'zinc_order_fee_cents', 'planning_delivery_days', 'safety_buffer_days', 'round_lead_days',
    'reminder_1_after_heads_up_days', 'reminder_2_before_deadline_days',
    'final_notice_before_deadline_days', 'fastest_days_to_arrive',
    'default_over_budget_pct', 'zinc_gift_message_max_chars', 'test_action_link_hours',
    'install_tip_snooze_days', 'capture_text_max_chars', 'capture_screenshot_max_bytes',
    'person_photo_max_upload_bytes', 'person_photo_px', 'contact_photo_timeout_ms', 'contact_photo_concurrency',
    'capture_fact_min_confidence_pct', 'capture_extraction_enabled', 'capture_extract_timeout_ms',
    'round_engine_enabled', 'round_lock_minutes', 'round_max_attempts',
    'store_page_read_enabled', 'store_page_read_timeout_ms', 'store_page_read_max_bytes',
    'guided_questions_max', 'guided_answer_max_facts', 'readiness_points_interests', 'readiness_points_wants',
    'readiness_points_avoid', 'readiness_points_sizes', 'readiness_points_brands', 'readiness_points_owns',
    'readiness_points_own_list', 'readiness_ready_pct', 'readiness_meter_enabled',
    'capture_read_estimate_cents', 'hold_reminder_days', 'hold_final_days',
    'order_price_margin_pct', 'zinc_ordering_enabled',
    'zinc_timeout_ms', 'placing_stale_minutes', 'zinc_place_budget_ms',
    'zinc_retry_attempts', 'zinc_retry_base_ms', 'zinc_webhook_max_bytes',
    'check_address_link_days', 'check_address_retry_days',
    'inbound_email_enabled', 'inbound_match_max_choices', 'inbound_max_per_user_per_day', 'inbound_link_hours',
    'inbound_thread_lookup_max', 'inbound_thread_lookup_days', 'inbound_prune_days',
    'action_link_prune_days',
    'saved_gifts_max', 'list_link_card_enabled',
    'idea_engine_enabled', 'idea_candidates', 'idea_max_searches', 'idea_ai_max_tokens', 'idea_keep_min', 'idea_keep_max',
    'idea_ai_timeout_ms', 'idea_zinc_timeout_ms', 'idea_tax_estimate_pct', 'idea_run_estimate_cents', 'idea_run_max_cents',
    'idea_round_runs_max', 'idea_rounds_per_tick', 'idea_run_lease_ms', 'tick_deadline_ms', 'zinc_lookup_cents',
    'zinc_requests_per_second', 'list_photo_width_px', 'list_photo_jpeg_quality', 'list_photo_max_bytes',
    'extension_add_enabled', 'list_photo_cleanup_batch', 'list_photo_cleanup_min_age_minutes',
    'amazon_paste_lookup_enabled', 'amazon_paste_lookups_per_user_per_day', 'amazon_paste_lookup_timeout_ms',
    'amazon_paste_lookups_per_day_total', 'round_fanout_enabled', 'idea_round_runs_per_day',
    'idea_list_lookups_max', 'idea_list_min', 'idea_list_keep_max', 'list_max_items', 'list_max_favorites',
    'idea_candidates_per_open_slot', 'idea_candidates_min', 'idea_run_poll_ms',
    'amazon_short_link_enabled', 'amazon_short_link_timeout_ms',
    'moved_dates_close_rounds',
    'health_email_enabled', 'health_all_clear_weekday', 'ai_credit_low_cents', 'zinc_app_balance_low_cents',
    'health_vendor_timeout_ms', 'health_launch_numbers',
    'order_tracking_enabled', 'zinc_tracking_fetch_enabled', 'late_check_enabled', 'tracking_prune_days', 'shipped_email_enabled', 'ordered_email_wait_minutes', 'morning_email_enabled', 'morning_email_wait_minutes', 'morning_email_stuck_minutes',
    'cost_tracking_enabled', 'cost_window_days', 'cost_record_timeout_ms', 'cost_tracking_since',
    'reactions_enabled', 'reaction_prompt_after_days', 'reaction_close_days', 'reaction_note_max_chars',
    'gift_progress_days', 'restore_rejected_ideas_enabled',
    'amazon_free_shipping_from_cents', 'amazon_shipping_estimate_cents',
    'google_import_enabled', 'concierge_requests_per_day',
    'person_photo_stored_max_bytes', 'storage_files_per_account',
    'idea_busy_retry_seconds', 'idea_busy_retries_max',
    'list_birthday_enabled', 'list_sizes_enabled',
    'list_reveal_enabled', 'list_reveal_email_enabled', 'list_reveal_delay_days', 'list_reveal_join_days',
    'list_reveal_catch_up_days', 'list_reveal_batch_max', 'list_reveal_since',
    'photo_repair_enabled', 'photo_repair_per_run', 'photo_repair_budget_ms', 'photo_repair_claim_minutes', 'photo_repair_max_attempts',
    'photo_repair_backoff_days', 'photo_repair_max_age_days', 'photo_repair_min_px',
    'connect_enabled', 'zinc_fee_cents', 'card_fee_bps', 'card_fee_fixed_cents',
    'fee_part_ai_cents', 'fee_part_running_cents', 'stripe_timeout_ms', 'card_session_minutes', 'fee_label', 'fee_pricing_note',
    'over_max_charge_days', 'card_hold_alert_days',
    'share_season_name', 'share_season_start', 'share_season_end', 'iphone_shortcut_url',
    'concierge_open', 'storage_files_per_paid_account',
    'idea_ondemand_runs_per_day', 'idea_ondemand_runs_per_day_total', 'capture_reads_per_day', 'capture_reads_per_day_total',
    'card_sessions_per_day', 'card_sessions_per_day_total',
    'list_buy_enabled', 'list_buy_checks_per_day', 'list_buy_checks_per_day_total', 'list_buy_check_minutes', 'direct_buy_enabled',
    'list_buy_reshow_max_increase_pct',
    'store_failure_retries_per_gift',
    'tax_by_address_enabled', 'tax_learned_tolerance_bps', 'tax_estimate_buffer_bps',
    'idea_topup_rounds_max', 'idea_topup_min_ms', 'idea_zinc_429_retries', 'idea_zinc_429_wait_ms',
    'list_quote_reuse_hours', 'idea_walmart_fallback_enabled',
    'idea_page_photo_timeout_ms', 'walmart_free_shipping_from_cents', 'walmart_shipping_estimate_cents',
    'list_gift_unavailable_enabled'
  ],
  'every fee, limit, default and schedule setting is seeded'
);

select is(concierge.setting_int('install_tip_snooze_days'), 14, 'the install tip snoozes for 14 days by default');
select is(concierge.setting_int('idea_run_estimate_cents'), 50, 'an idea run is estimated at 50 cents, a top-up included (T120)');
select is(concierge.setting_int('idea_walmart_fallback_enabled'), 1, 'an AI idea Amazon misses is searched at Walmart by default (T124)');

select * from finish();
rollback;
