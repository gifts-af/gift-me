-- Expanding a pasted US Amazon short link (a.co, amzn.to) on the server to the
-- amazon.com address it points to (T108). The switch turns it off without a
-- deploy (E7): 0 = off, and a short link gets the paste-the-full-address message.
insert into concierge.app_settings (key, value, description) values
  ('amazon_short_link_enabled', '1', 'Expand a pasted a.co or amzn.to link to its amazon.com address on the server (T108). 1 = on, 0 = off.'),
  ('amazon_short_link_timeout_ms', '3000', 'Most time (ms) the server waits for Amazon''s short-link redirect before giving up.')
on conflict (key) do nothing;
