"use server";

import { errorFields, logEvent } from "@/lib/log";
import { createClient } from "@/lib/supabase/server";

// Remembers on the account that My list's "Install the iPhone shortcut" line
// is done with: it was used (the page opened through a share on an iPhone) or
// dismissed. Only the first time counts, so the date says when. A failure is
// logged; the line is already gone from the screen and may come back next visit.
export async function hideShortcutLinkAction(): Promise<void> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims?.sub;
  if (!userId) return;
  const { data, error } = await supabase
    .from("profiles")
    .update({ iphone_shortcut_hidden_at: new Date().toISOString() })
    .eq("id", userId)
    .is("iphone_shortcut_hidden_at", null)
    .select("id");
  if (error) logEvent("iphone_shortcut.hide_failed", { user_id: userId, ...errorFields(error) });
  else if (data.length > 0) logEvent("iphone_shortcut.hidden", { user_id: userId });
}
