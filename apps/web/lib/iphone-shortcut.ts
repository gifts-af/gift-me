import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@gifts-af/core";
import { errorFields, logEvent } from "@/lib/log";

const KEY = "iphone_shortcut_url";

/** The setting's value as a link to show, or null: empty, not text, or not an iCloud Shortcut link. */
export function shortcutLink(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && url.hostname === "www.icloud.com" && url.pathname.startsWith("/shortcuts/")
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

/**
 * The iCloud link to the "Save to GiftsAF" iPhone Shortcut (app_settings
 * iphone_shortcut_url, T23), or null while there's none. Read with the service
 * role, because guests can't read settings. A failed read is logged and hides
 * the link rather than the list.
 */
export async function iphoneShortcutUrl(db: SupabaseClient<Database>): Promise<string | null> {
  const { data, error } = await db.schema("concierge").from("app_settings").select("value").eq("key", KEY).maybeSingle();
  if (error || !data) {
    logEvent("iphone_shortcut.unreadable", error ? errorFields(error) : { missing: true });
    return null;
  }
  const link = shortcutLink(data.value);
  if (link === null && typeof data.value === "string" && data.value.trim()) logEvent("iphone_shortcut.not_a_link", {});
  return link;
}
