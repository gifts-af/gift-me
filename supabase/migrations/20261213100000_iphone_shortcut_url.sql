-- The iCloud link to the iPhone "Save to GiftsAF" Shortcut. My list shows an
-- "Install the iPhone shortcut" link to it, on iPhone and iPad, once it's set; an empty string
-- means there's no Shortcut yet, and the link stays hidden. Building the
-- Shortcut and setting this: design/operations.md > iPhone Save to GiftsAF
-- Shortcut. Data only, expand-only (E7); off switch: set it back to "".

insert into concierge.app_settings (key, value, description) values
  ('iphone_shortcut_url', '""',
   'iCloud link (https://www.icloud.com/shortcuts/...) to the "Save to GiftsAF" iPhone Shortcut. My list links to it when set; "" hides the link.')
on conflict (key) do nothing;
