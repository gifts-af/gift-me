import "server-only";
import type { Extract } from "@/lib/ai/extract";
import { createClient } from "@/lib/supabase/server";
import type { SaveResult } from "../settings";
import type { RecordCost } from "../costs/record";
import { processCapture } from "./extract";
import { createCookieCaptureStore } from "./supabase-store";
import { errorFields, logEvent } from "@/lib/log";

/** What Read them now says once the day's capture reads are used up (capture_reads_per_day). */
export const READ_LIMIT_MESSAGE = "You've read today's captures. Try again tomorrow.";

/** Reads the person's pending and failed captures, one at a time. */
export async function readUnreadCaptures(
  extract: Extract,
  recordCost: RecordCost,
  personId: string,
): Promise<SaveResult> {
  const store = await createCookieCaptureStore();
  if (!store) return { ok: false, error: "Your session ended. Sign in again." };
  const { data, error } = await (await createClient())
    .schema("concierge")
    .from("captures")
    .select("id")
    .eq("person_id", personId)
    .in("status", ["pending", "failed"])
    .order("created_at");
  if (error) {
    logEvent("capture.list_unread_failed", { person_id: personId, ...errorFields(error) });
    return { ok: false, error: "Couldn't read them. Try again." };
  }
  let failed = 0;
  for (const { id } of data) {
    const result = await processCapture(store, extract, recordCost, id);
    // The day's reads are used up: the rest wait unread for tomorrow too, and trying again won't help today.
    if (result.reason === "read_limit") return { ok: false, error: READ_LIMIT_MESSAGE };
    if (result.status !== "extracted") failed++;
  }
  return failed === 0 ? { ok: true } : { ok: false, error: "Couldn't read them. Try again." };
}
