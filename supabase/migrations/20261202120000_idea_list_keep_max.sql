-- Leave room for AI ideas next to list gifts (T105, revising T82): a round keeps at most
-- this many list gifts, and AI ideas fill the rest of idea_keep_max. Setting it to
-- idea_keep_max turns the cap off. Data only, expand-only (E7).
insert into concierge.app_settings (key, value, description) values
  ('idea_list_keep_max', '3', 'The most list gifts one idea run keeps; AI ideas fill the rest of idea_keep_max. Set it to idea_keep_max to turn the cap off.')
on conflict (key) do nothing;

update concierge.app_settings
set description = 'With the list cap off (idea_list_keep_max = idea_keep_max) only: with fewer list gifts than this qualifying in a run, the AI brainstorm adds ideas; with this many or more it doesn''t run.'
where key = 'idea_list_min';
