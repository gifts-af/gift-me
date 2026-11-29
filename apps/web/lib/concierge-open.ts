import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cacheLife } from "next/cache";
import type { Database } from "@gifts-af/core";
import { errorFields, logEvent } from "@/lib/log";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Whether the concierge is taking new people (app_settings concierge_open, T23).
 * Read with the service role because a signed-out visitor can't read settings.
 * A missing or unreadable setting is logged and reads as closed, so the home
 * page never promises what the database may not give.
 */
export async function readConciergeOpen(db: SupabaseClient<Database>): Promise<boolean> {
  const { data, error } = await db.schema("concierge").from("app_settings").select("value").eq("key", "concierge_open").maybeSingle();
  if (error || !data) {
    logEvent("concierge_open.unreadable", error ? errorFields(error) : { missing: true });
    return false;
  }
  return data.value === 1 || data.value === "1";
}

// For the public pages, which render ahead of time: "minutes" lets the switch
// reach the button soon after it's flipped, without a deploy (E7).
export async function conciergeOpenNow(): Promise<boolean> {
  "use cache";
  cacheLife("minutes");
  try {
    return await readConciergeOpen(createAdminClient());
  } catch (error) {
    // No service key (a build without secrets, say): closed, like an unreadable setting.
    logEvent("concierge_open.unreadable", errorFields(error));
    return false;
  }
}
