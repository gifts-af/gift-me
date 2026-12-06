import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cacheLife } from "next/cache";
import { feeParts, type Database } from "@gifts-af/core";
import { errorFields, logEvent } from "@/lib/log";
import { createAdminClient } from "@/lib/supabase/admin";
import shots from "@/scripts/home-shots.json";

// The home page's cost screen (s5) is a real payment. Its goods (price, shipping and tax) and the
// fee it shows are written next to the picture in home-shots.json, so a recapture updates them
// together. The caption gives today's fee on those goods, so the figures follow the settings.
const costShot = shots.screens.find((s) => s.file === "s5-costs") as { goodsCents: number; feeCents: number };
export const COST_SCREEN = { goodsCents: costShot.goodsCents, feeCents: costShot.feeCents };

// The FAQ's and /llms.txt's worked example: a round, typical gift price (store price, shipping
// and tax together) that reads naturally in a sentence. Only the wording uses it; the fee on it
// comes from the settings like every other fee shown.
export const FAQ_EXAMPLE_GOODS_CENTS = 4000;

export type FeeExample = {
  totalCents: number;
  orderingCents: number;
  aiCents: number;
  hostingCents: number;
  cardCents: number;
  // The card company's rate, for wording like "2.9% + 30¢" (the home page FAQ, /llms.txt).
  cardBps: number;
  cardFixedCents: number;
};

const KEYS = ["fee_part_ai_cents", "fee_part_running_cents", "zinc_fee_cents", "card_fee_bps", "card_fee_fixed_cents"] as const;

/** The GiftsAF fee on `goodsCents`, split like the (i) sheet, from the settings; null if one is missing. */
export function feeExample(goodsCents: number, settings: Record<string, unknown>): FeeExample | null {
  // Only a whole number, or a string of digits, counts: null or "" must not read as 0.
  const whole = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : null);
  const n = Object.fromEntries(KEYS.map((k) => [k, whole(settings[k])])) as Record<(typeof KEYS)[number], number | null>;
  if (KEYS.some((k) => n[k] === null)) return null;
  const parts = feeParts(goodsCents, {
    marginCents: n.fee_part_ai_cents! + n.fee_part_running_cents!,
    zincFeeCents: n.zinc_fee_cents!,
    cardFeeBps: n.card_fee_bps!,
    cardFeeFixedCents: n.card_fee_fixed_cents!,
  });
  return {
    totalCents: parts.totalFeeCents,
    orderingCents: parts.zincFeeCents,
    aiCents: n.fee_part_ai_cents!,
    hostingCents: n.fee_part_running_cents!,
    cardCents: parts.cardFeeCents,
    cardBps: n.card_fee_bps!,
    cardFixedCents: n.card_fee_fixed_cents!,
  };
}

/** Read with the service role, because a signed-out visitor can't read settings. */
export async function readFeeExample(db: SupabaseClient<Database>, goodsCents: number): Promise<FeeExample | null> {
  const { data, error } = await db.schema("concierge").from("app_settings").select("key,value").in("key", [...KEYS]);
  if (error) throw new Error(`Reading the fee settings failed: ${error.message}`);
  const example = feeExample(goodsCents, Object.fromEntries((data ?? []).map((r) => [r.key, r.value])));
  // Like concierge_open: a missing setting throws, so it's logged rather than quietly hiding the split.
  if (!example) throw new Error("A fee setting is missing or not whole cents.");
  return example;
}

// Like conciergeOpenNow: cached for minutes, and a failed read is logged and returned as null,
// so the caption leaves today's split out rather than guessing it.
export async function feeExampleNow(goodsCents: number): Promise<FeeExample | null> {
  "use cache";
  cacheLife("minutes");
  try {
    return await readFeeExample(createAdminClient(), goodsCents);
  } catch (error) {
    logEvent("fee_example.unreadable", errorFields(error));
    return null;
  }
}
