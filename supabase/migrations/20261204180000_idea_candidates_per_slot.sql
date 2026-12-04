-- Ask the AI for only as many candidates as the open slots need (T112): idea_candidates_per_open_slot
-- for each slot list gifts leave open, at least idea_candidates_min and at most idea_candidates.
-- Data only, expand-only (E7).
insert into concierge.app_settings (key, value, description) values
  ('idea_candidates_per_open_slot', '2', 'Candidates the AI is asked for per idea slot list gifts leave open (idea_keep_max less list gifts kept), between idea_candidates_min and idea_candidates.'),
  ('idea_candidates_min', '3', 'The fewest candidates the AI is asked for in one run, however few slots are open.')
on conflict (key) do nothing;

update concierge.app_settings
set description = 'The most product ideas the AI is asked for in one run: the ceiling for idea_candidates_per_open_slot. Set idea_candidates_per_open_slot to this to always ask for this many.'
where key = 'idea_candidates';
