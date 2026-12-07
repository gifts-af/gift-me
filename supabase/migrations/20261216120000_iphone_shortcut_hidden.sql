-- When My list stopped showing "Install the iPhone shortcut" for this account:
-- the person arrived through the Shortcut on an iPhone or iPad (so it's
-- installed), or tapped the line's dismiss. Null means it still shows. Kept on
-- the account so it follows them to another device; a guest's is kept on the
-- device instead. Expand-only (E7); setting it back to null shows the link again.

alter table public.profiles add column iphone_shortcut_hidden_at timestamptz;

-- The owner sets it from My list (the existing profile policies limit them to their own row).
grant update (iphone_shortcut_hidden_at) on public.profiles to authenticated;
