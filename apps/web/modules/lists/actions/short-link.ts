"use server";

import { unstable_rethrow } from "next/navigation";
import { appSettingInt } from "@/lib/app-settings";
import { errorFields, logEvent } from "@/lib/log";
import { createClient } from "@/lib/supabase/server";
import { expandAmazonShortLink, shortHost, type ShortLinkResult } from "@/modules/lists/lib/short-link";

const MAX_URL_LENGTH = 2048;

/**
 * Expands a pasted US Amazon short link (a.co, amzn.to) to the amazon.com
 * address it points to (T108), for Paste a link on My list. Reachable by
 * direct POST like any Server Action, so it checks the input and sign-in
 * itself: only signed-in people can make our server send a request. The work,
 * and its host checks, are in expandAmazonShortLink(); this only builds what
 * it needs (E3).
 */
export async function expandShortLink(
  url: unknown,
): Promise<ShortLinkResult | { ok: false; reason: "signed_out" | "settings_missing" | "settings_error" }> {
  // Not logged: anything but a short string never came from Paste a link.
  if (typeof url !== "string" || url.length > MAX_URL_LENGTH) return { ok: false, reason: "bad_url" };

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims?.sub;
  if (typeof userId !== "string") return { ok: false, reason: "signed_out" };

  let enabled: number;
  let timeoutMs: number;
  try {
    [enabled, timeoutMs] = await Promise.all([
      appSettingInt("amazon_short_link_enabled", supabase),
      appSettingInt("amazon_short_link_timeout_ms", supabase),
    ]);
  } catch (error) {
    unstable_rethrow(error);
    // Either way it acts as switched off. A missing row means the code
    // deployed before its migration; anything else is the database failing.
    const missing = error instanceof Error && error.message.endsWith(" is missing.");
    const outcome = missing ? "settings_missing" : "settings_error";
    logEvent("lists.short_link_expanded", { ...errorFields(error), user_id: userId, host: shortHost(url), outcome });
    return { ok: false, reason: outcome };
  }

  return expandAmazonShortLink(
    { url, userId },
    { enabled: enabled === 1, timeoutMs },
    { fetch: (target, init) => fetch(target, init), log: logEvent, now: Date.now },
  );
}
