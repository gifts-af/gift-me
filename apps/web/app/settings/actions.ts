"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@gifts-af/core";
import { createClient } from "@/lib/supabase/server";
import { isTimeZone } from "@/lib/time-zones";
import { errorFields, logEvent } from "@/lib/log";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  createSupabaseNotifyStore,
  defaultChannels,
  hasConciergeAccess,
  removeCard,
  saveCardPhone,
  saveConciergeSettings,
  sendTestNotification,
  type SaveResult,
} from "@/modules/concierge";
import { baseUrlFrom } from "./base-url";
import { stripeWiring } from "@/lib/wiring";
import { siteUrl } from "@/lib/site-url";
import { z } from "zod";
import type { RemoveCardResult, SavePhoneResult } from "./card-paying";

// Saves the time zone on its own, as the picker on Settings needs (ALL-115).
export async function saveTimezone(zone: string): Promise<SaveResult> {
  const value = String(zone);
  if (!isTimeZone(value)) return { ok: false, error: "Pick a time zone from the list." };

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims?.sub;
  if (!userId) return { ok: false, error: "Your session ended. Sign in again." };

  const { error } = await supabase.from("profiles").update({ timezone: value }).eq("id", userId);
  if (error) {
    logEvent("settings.timezone_save_failed", { user_id: userId, ...errorFields(error) });
    return { ok: false, error: "Your time zone couldn't be saved. Try again." };
  }
  revalidatePath("/settings");
  return { ok: true };
}

// Saves the name a shared list shows. Empty clears it. The database shows no
// name with an @ in it (public.shown_name), so one isn't saved.
const MAX_DISPLAY_NAME = 80; // public.profiles.display_name's check
export async function saveDisplayName(name: string): Promise<SaveResult> {
  const value = String(name ?? "").trim();
  if (value.length > MAX_DISPLAY_NAME) return { ok: false, error: `Keep your name to ${MAX_DISPLAY_NAME} characters.` };

  if (value.includes("@")) return { ok: false, error: "Use a name without an @, not an email address." };

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims?.sub;
  if (!userId) return { ok: false, error: "Your session ended. Sign in again." };

  const { error } = await supabase.from("profiles").update({ display_name: value || null }).eq("id", userId);
  if (error) {
    logEvent("settings.display_name_save_failed", { user_id: userId, ...errorFields(error) });
    return { ok: false, error: "Your name couldn't be saved. Try again." };
  }
  revalidatePath("/settings");
  revalidatePath("/settings/name");
  revalidatePath("/lists");
  return { ok: true };
}

// Saves the over-budget allowance on its own, as its page needs (ALL-115).
export async function saveOverBudget(value: string): Promise<SaveResult> {
  const result = await saveConciergeSettings({ overBudgetPct: String(value) });
  if (!result.ok) return result;
  revalidatePath("/settings");
  revalidatePath("/settings/over-budget");
  return { ok: true };
}

// Sends the signed-in user a real notification email, so they can see what
// reminders will look like and that the links work.
export async function sendTestEmail(): Promise<{ ok: true } | { ok: false; error: string }> {
  const failed = { ok: false, error: "We couldn't send it. Try again in a minute." } as const;
  let userId: string | null = null;
  try {
    const supabase = (await createClient()) as unknown as SupabaseClient<Database>;
    const { data: auth, error } = await supabase.auth.getClaims();
    if (error) throw error;
    userId = auth?.claims?.sub ?? null;
    if (!userId) return { ok: false, error: "Your session ended. Sign in again." };
    if (!(await hasConciergeAccess(supabase, userId))) {
      return { ok: false, error: "This is part of the concierge, which you don't have yet." };
    }
    const requestHeaders = await headers();
    const baseUrl = baseUrlFrom(requestHeaders);
    if (!baseUrl) return failed;
    const result = await sendTestNotification(userId, {
      store: createSupabaseNotifyStore(),
      channels: defaultChannels(process.env),
      baseUrl,
      now: new Date(),
    });
    return result.ok ? { ok: true } : failed;
  } catch (error) {
    unstable_rethrow(error);
    logEvent("settings.test_email_failed", { user_id: userId, ...errorFields(error) });
    return failed;
  }
}

// The Settings list shows the card row, so it changes with the paying page.
function refreshPaying() {
  revalidatePath("/settings");
}

// ─── paying by card ──────────────────────────────────────────────────────────

/**
 * Settings > Remove card. Refused while a gift is being bought with it ("placing"): nothing
 * changes. Otherwise the card is forgotten here first, then detached at Stripe; a detach that
 * failed is logged by the module and the card is still gone on our side.
 */
export async function removeCardAction(): Promise<RemoveCardResult> {
  const supabase = await createClient();
  const userId = (await supabase.auth.getClaims()).data?.claims?.sub;
  if (!userId) return { ok: false, error: "session" };
  try {
    const db = createAdminClient();
    const stripe = await stripeWiring(db);
    if (!stripe) return { ok: false, error: "failed" };
    const out = await removeCard({ db, now: new Date(), stripe, siteUrl: siteUrl() }, userId);
    if (out === "placing") return { ok: false, error: "placing" };
    refreshPaying();
    return { ok: true };
  } catch (error) {
    logEvent("card.remove_failed", { user_id: userId, ...errorFields(error) });
    return { ok: false, error: "failed" };
  }
}

/** Settings > Your phone for a card buyer (Zinc needs one on every order). */
export async function saveCardPhoneAction(raw: string): Promise<SavePhoneResult> {
  const value = z.string().max(40).safeParse(raw);
  if (!value.success) return { ok: false, error: "Enter a valid 10-digit US phone number." };
  const supabase = await createClient();
  const userId = (await supabase.auth.getClaims()).data?.claims?.sub;
  if (!userId) return { ok: false, error: "Your session ended. Sign in again." };
  try {
    const out = await saveCardPhone({ db: createAdminClient(), now: new Date() }, userId, value.data);
    if (out === "bad_phone") return { ok: false, error: "Enter a valid 10-digit US phone number." };
    refreshPaying();
    return { ok: true };
  } catch (error) {
    logEvent("card.phone_save_failed", { user_id: userId, ...errorFields(error) });
    return { ok: false, error: "That didn't work. Try again in a minute." };
  }
}
