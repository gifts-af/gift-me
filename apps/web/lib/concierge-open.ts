import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cacheLife } from "next/cache";
import type { Database } from "@gifts-af/core";
import { errorFields, logEvent } from "@/lib/log";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Whether the concierge is taking new people (app_settings concierge_open, T23).
 * Read with the service role because a signed-out visitor can't read settings.
 * A missing or unreadable setting throws, so the cached wrapper never stores a
 * blip as an answer.
 */
export async function readConciergeOpen(db: SupabaseClient<Database>): Promise<boolean> {
  const { data, error } = await db.schema("concierge").from("app_settings").select("value").eq("key", "concierge_open").maybeSingle();
  if (error) throw new Error(`Reading setting concierge_open failed: ${error.message}`);
  if (!data) throw new Error("Setting concierge_open is missing.");
  return data.value === 1 || data.value === "1";
}

// null is a failed read. Next re-throws an error from a cached function even
// when the caller catches it, which would fail a build with no service key, so
// a failure is returned instead. A shorter life for it would make the page
// dynamic, so it's kept for the same minute and then read again.
async function readConciergeOpenCached(): Promise<boolean | null> {
  "use cache";
  // "minutes" lets the switch reach the button soon after it's flipped, without a deploy (E7).
  cacheLife("minutes");
  try {
    return await readConciergeOpen(createAdminClient());
  } catch (error) {
    // Logged in here because the clock can't be read outside a cache scope while prerendering.
    logEvent("concierge_open.unreadable", errorFields(error));
    return null;
  }
}

/** For the public pages. A failed read (already logged) reads as closed, so they never promise what the database may not give. */
export async function conciergeOpenNow(): Promise<boolean> {
  return (await readConciergeOpenCached()) === true;
}
