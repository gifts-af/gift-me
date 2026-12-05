"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { FACT_VALUE_MAX, RATINGS, type BudgetFit, type Database } from "@gifts-af/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { errorFields, logEvent } from "@/lib/log";
import { siteUrl } from "@/lib/site-url";
import { buyingWiring, lookupWiring, roundDbDeps, settingInt, stripeWiring } from "@/lib/wiring";
import {
  approveAndBuy,
  costRecorder,
  dropFailedOrder,
  fixHeldAddress,
  type FixAddressResult,
  markGiftArrived,
  MAX_BUDGET_CENTS,
  parseBudget,
  quoteFailedOrder,
  quoteRound,
  type QuoteError,
  rejectionOutlook,
  type RejectionOutlook,
  rejectRoundIdeas,
  saveCardPhone,
  replaceFailedOrder,
  replacementMaxCents,
  roundAccess,
  saveReaction,
  setRoundBudget,
  skipRound,
  startCardSession,
  tellDelivered,
  type ReactionRefusal,
  type ShipTo,
} from "@/modules/concierge";
import type { BudgetResult, RejectResult } from "./[id]/round-screen";
import type { CheckResult } from "./[id]/fix/[orderId]/fix-screen";
import type { BuyResult } from "./outcome";
import type { StartCardResult } from "./card-ui";
import { baseUrlFrom } from "../settings/base-url";
import type { PickAgainResult, SkipResult } from "./ways-out";

// The round, confirm and fix pages' server actions (ALL-29). Each takes the user from the session, validates
// its input, and leaves ownership to the module, which checks the round is theirs again on the
// server (Next's server-actions.md > Security). They return only what the screen shows.

const Code = z.enum(["has_it", "not_style", "too_pricey", "too_generic"]);
const RoundId = z.uuid();

async function signedIn(): Promise<{ userId: string; userDb: SupabaseClient<Database> } | null> {
  const supabase = await createClient();
  const userId = (await supabase.auth.getClaims()).data?.claims?.sub;
  return userId ? { userId, userDb: supabase as unknown as SupabaseClient<Database> } : null;
}

const RejectForm = z.object({
  code: Code,
  owned: z.uuid().nullable(),
  // The profile_facts limit, after trimming; the module checks it again (too_long).
  text: z.string().trim().max(FACT_VALUE_MAX),
  expectMore: z.enum(["0", "1"]),
}).refine((f) => f.code !== "has_it" || f.owned !== null);

const field = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" ? v : null;
};

/** "None of these" (AC-12, AC-13a). */
export async function rejectAction(roundId: string, form: FormData): Promise<RejectResult> {
  const id = RoundId.safeParse(roundId);
  const parsed = RejectForm.safeParse({
    code: field(form, "code"),
    owned: field(form, "owned") || null,
    text: field(form, "text") ?? "",
    expectMore: field(form, "expectMore"),
  });
  if (!id.success || !parsed.success) return { ok: false, error: "bad_form" };
  const user = await signedIn();
  if (!user) return { ok: false, error: "session" };

  const { code, owned, text, expectMore } = parsed.data;
  const result = await rejectRoundIdeas(
    { userId: user.userId, roundId: id.data, code, text: text || null, ownedIdeaId: owned, expectMore: expectMore === "1" },
    roundDbDeps(new Date()),
  );
  if (result.ok) revalidatePath(`/rounds/${id.data}`);
  return result;
}

/**
 * What this reason will do, for the sheet to say (AC-13a). Only reads; the round
 * must be the signed-in user's. Null when it can't say.
 */
export async function rejectionOutlookAction(
  roundId: string,
  input: { code: string; ownedIdeaId: string | null; text: string | null },
): Promise<RejectionOutlook | null> {
  const id = RoundId.safeParse(roundId);
  const parsed = z
    .object({ code: Code, ownedIdeaId: z.uuid().nullable(), text: z.string().trim().max(FACT_VALUE_MAX).nullable() })
    .safeParse(input);
  if (!id.success || !parsed.success) return null;
  const user = await signedIn();
  if (!user) return null;
  const deps = roundDbDeps(new Date());
  if ((await roundAccess(id.data, user.userId, deps)) !== "mine") return null;
  const { code, ownedIdeaId, text } = parsed.data;
  return rejectionOutlook({ roundId: id.data, code, text: text || null, ownedIdeaId }, deps);
}

const BUDGET_MESSAGES = {
  busy: "This round is busy right now. Try again in a minute.",
  already_set: "This round already has a budget. Reload to see it.",
  not_open: "This round can't be changed now. Reload to see what happened.",
} as const;

/** "Your budget" on a round that has none (AC-9). */
export async function setBudgetAction(roundId: string, form: FormData): Promise<BudgetResult> {
  const id = RoundId.safeParse(roundId);
  if (!id.success) return { ok: false, error: "That didn't go through. Reload and try again." };
  const raw = z.string().max(20).safeParse(field(form, "budget") ?? "");
  if (!raw.success) return { ok: false, error: "Enter an amount like 75 or 75.50." };
  const parsed = parseBudget(raw.data);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  // Left empty, nothing is saved (AC-9).
  if (parsed.cents === null) return { ok: false, error: "Enter an amount like 75 or 75.50." };
  if (parsed.cents > MAX_BUDGET_CENTS) return { ok: false, error: "That amount is too large." };
  const user = await signedIn();
  if (!user) return { ok: false, error: "Your session ended. Sign in again." };

  const result = await setRoundBudget({ userId: user.userId, roundId: id.data, budgetCents: parsed.cents }, user.userDb, roundDbDeps(new Date()));
  if (result === "saved" || result === "already_set") revalidatePath(`/rounds/${id.data}`);
  return result === "saved" ? { ok: true } : { ok: false, error: BUDGET_MESSAGES[result] };
}

// ─── buying (the confirm and fix pages) ──────────────────────────────────────

const Text = z.string().max(200);
// An address typed on the buy screen for someone who has none; `line1` marks it typed.
const Typed = {
  firstName: Text.nullable(),
  lastName: Text.nullable(),
  line1: Text.nullable(),
  line2: Text.nullable(),
  city: Text.nullable(),
  state: Text.nullable(),
  zip: Text.nullable(),
};
const ShipToForm = z.discriminatedUnion("shipTo", [
  z.object({ shipTo: z.literal("recipient"), ...Typed }),
  z.object({ shipTo: z.literal("buyer"), ...Typed }),
  z.object({
    shipTo: z.literal("other"),
    firstName: Text,
    lastName: Text,
    line1: Text,
    line2: Text,
    city: Text,
    state: Text,
    zip: Text,
    saveToPerson: z.literal("1").nullable(),
  }),
]);

/** Where it ships, from the form: undefined when the form doesn't say, null when it's malformed. */
function shipToOf(form: FormData): ShipTo | undefined | null {
  if (form.get("shipTo") === null) return undefined;
  const keys = ["shipTo", "firstName", "lastName", "line1", "line2", "city", "state", "zip", "saveToPerson"];
  const parsed = ShipToForm.safeParse(Object.fromEntries(keys.map((k) => [k, field(form, k)])));
  if (!parsed.success) return null;
  const d = parsed.data;
  // The address itself is checked in the module (checkAddress); a bad one is no_address.
  if (d.shipTo !== "other") {
    if (d.line1 === null) return { kind: d.shipTo };
    const text = (v: string | null) => v ?? "";
    const address = { firstName: text(d.firstName), lastName: text(d.lastName), line1: d.line1, line2: text(d.line2), city: text(d.city), state: text(d.state), zip: text(d.zip) };
    return { kind: d.shipTo, address };
  }
  const { firstName, lastName, line1, line2, city, state, zip } = d;
  return { kind: "other", address: { firstName, lastName, line1, line2, city, state, zip }, saveToPerson: d.saveToPerson === "1" };
}

/** Only the "Buy anyway" button sends over=1. The module checks the budget and allowance either way. */
const overOf = (form: FormData) => field(form, "over") === "1";

/**
 * A card buyer's cap ("never charge more than") as the page showed it: undefined when it didn't send one, null
 * when it's malformed. The module refuses a card buy without it (price_changed).
 */
function shownMaxOf(form: FormData): number | undefined | null {
  const raw = field(form, "shownMaxCents");
  if (raw === null) return undefined;
  const parsed = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** The confirm page's one button (AC-2, AC-4, AC-6, AC-8, AC-10, AC-11). */
export async function buyAction(roundId: string, form: FormData): Promise<BuyResult> {
  const id = RoundId.safeParse(roundId);
  // Input bounds, checked before anything else; not business limits. The page links at most the
  // round's ideas, and the module checks each idea is the round's and the note against
  // zinc_gift_message_max_chars (T23).
  const ideas = z.array(z.uuid()).min(1).max(50).safeParse((field(form, "ideas") ?? "").split(","));
  const note = z.string().max(2000).safeParse(field(form, "note") ?? "");
  const shipTo = shipToOf(form);
  const shownMax = shownMaxOf(form);
  // The phone a card buyer gives above Buy now when none is saved; an input bound, not a rule.
  const phone = z.string().max(40).optional().safeParse(field(form, "phone") ?? undefined);
  if (!id.success || !ideas.success || !note.success || shipTo === null || shownMax === null || !phone.success) return { ok: false, error: "bad_form" };
  const user = await signedIn();
  if (!user) return { ok: false, error: "session" };

  const { purchase } = await buyingWiring(new Date(), process.env, { user_id: user.userId });
  if (!purchase) return { ok: false, error: "zinc_off" };
  // Saved first, as Settings saves it: an order needs it (check_card_order), and it stays saved
  // even if this buy is refused. Only a card buyer's is saved here.
  if (phone.data !== undefined) {
    let saved: Awaited<ReturnType<typeof saveCardPhone>>;
    try {
      saved = await saveCardPhone({ db: createAdminClient(), now: new Date() }, user.userId, phone.data);
    } catch (error) {
      // Before approveAndBuy, so nothing is bought: "try again", not the page's "check the gift's page". Ids only (E6).
      logEvent("round_buy.phone_failed", { user_id: user.userId, round_id: id.data, ...errorFields(error) });
      return { ok: false, error: "try_again" };
    }
    if (saved === "bad_phone") return { ok: false, error: "bad_phone" };
  }
  const result = await approveAndBuy(
    {
      userId: user.userId,
      roundId: id.data,
      ideaIds: [...new Set(ideas.data)],
      // Never logged (E6); the module checks it against zinc_gift_message_max_chars.
      ...(note.data.trim() ? { giftMessage: note.data } : {}),
      overBudgetConfirmed: overOf(form),
      ...(shipTo ? { shipTo } : {}),
      ...(shownMax !== undefined ? { shownMaxCents: shownMax } : {}),
    },
    purchase,
  );
  if (result.ok) revalidatePath(`/rounds/${id.data}`);
  return result;
}

export type QuoteActionResult =
  | { ok: true; goodsFor: Record<string, number>; totalCents: number; fit: BudgetFit; capGoodsCents: number | null; neverMoreThanCents: number | null }
  | { ok: false; error: QuoteError | "bad_form" | "session" };

/**
 * A card buyer's figures for where the picks would ship, on every "Ship here" and change of
 * ship-to. The same form as buyAction's ideas and ship-to. Only reads: nothing is saved, no
 * vendor is called, and only totals go back, never the rate or where it came from (T61, D38).
 */
export async function quoteAction(roundId: string, form: FormData): Promise<QuoteActionResult> {
  const id = RoundId.safeParse(roundId);
  // The same input bounds as buyAction.
  const ideas = z.array(z.uuid()).min(1).max(50).safeParse((field(form, "ideas") ?? "").split(","));
  const shipTo = shipToOf(form);
  if (!id.success || !ideas.success || shipTo === null) return { ok: false, error: "bad_form" };
  const user = await signedIn();
  if (!user) return { ok: false, error: "session" };

  const quote = await quoteRound(roundDbDeps(new Date()), {
    userId: user.userId,
    roundId: id.data,
    ideaIds: [...new Set(ideas.data)],
    shipTo: shipTo ?? { kind: "recipient" },
  });
  if (typeof quote === "string") return { ok: false, error: quote };
  return {
    ok: true,
    goodsFor: Object.fromEntries(quote.picks.map((p) => [p.ideaId, p.goodsCents])),
    totalCents: quote.totalCents,
    fit: quote.fit,
    capGoodsCents: quote.capGoodsCents,
    neverMoreThanCents: quote.neverMoreThanCents,
  };
}

/** The fix page's "Check today's price" (AC-14): one paid lookup, only on the tap. */
export async function checkPriceAction(roundId: string, orderId: string): Promise<CheckResult> {
  const id = RoundId.safeParse(roundId);
  const order = RoundId.safeParse(orderId);
  if (!id.success || !order.success) return { ok: false, error: "bad_form" };
  const user = await signedIn();
  if (!user) return { ok: false, error: "session" };
  // With buying off here the gift can't be re-bought, so a paid lookup would be wasted.
  const { purchase } = await buyingWiring(new Date(), process.env, { user_id: user.userId });
  if (!purchase) return { ok: false, error: "zinc_off" };
  const lookup = await lookupWiring(createAdminClient());
  if (!lookup) return { ok: false, error: "unavailable" };
  // quoteFailedOrder checks the round and order are this user's and the round can still change,
  // reads with the service role and looks up on the app's own key; it never orders.
  const result = await quoteFailedOrder(
    { userId: user.userId, roundId: id.data, orderId: order.data },
    { ...roundDbDeps(new Date()), lookup, recordCost: costRecorder(createAdminClient) },
  );
  if (typeof result === "string") return { ok: false, error: result };
  // A card buyer's cap ("never charge more than") at today's price, which Buy again sends back (AC-4); a wallet buyer has none.
  const maxCents = result.byCard
    ? await replacementMaxCents(roundDbDeps(new Date()), {
        userId: user.userId,
        roundId: id.data,
        failedOrderId: order.data,
        totalCents: result.newCents,
      })
    : null;
  return { ok: true, oldCents: result.oldCents, newCents: result.newCents, maxCents };
}

/** The fix page's buttons (AC-14, AC-15, AC-15a): the same gift again, or the next-best one. */
export async function replaceAction(roundId: string, orderId: string, form: FormData): Promise<BuyResult> {
  const id = RoundId.safeParse(roundId);
  const order = RoundId.safeParse(orderId);
  const idea = RoundId.safeParse(field(form, "ideaId"));
  const shownRaw = field(form, "shownTotalCents");
  const shown = shownRaw === null ? null : z.coerce.number().int().min(0).safeParse(shownRaw);
  const shipTo = shipToOf(form);
  const shownMax = shownMaxOf(form);
  // The fix page never sends a typed address for the person or the buyer, and taking one here
  // would save it on them from a page that never said so.
  const typed = shipTo != null && shipTo.kind !== "other" && shipTo.address !== undefined;
  if (!id.success || !order.success || !idea.success || (shown !== null && !shown.success) || shipTo === null || typed || shownMax === null) {
    return { ok: false, error: "bad_form" };
  }
  const user = await signedIn();
  if (!user) return { ok: false, error: "session" };

  const { purchase } = await buyingWiring(new Date(), process.env, { user_id: user.userId });
  if (!purchase) return { ok: false, error: "zinc_off" };
  // Without the app's key, replaceFailedOrder refuses only a price rise (it must be looked up
  // again); a card re-buy goes at its saved estimate, never above the total shown.
  const lookup = await lookupWiring(createAdminClient());
  const result = await replaceFailedOrder(
    {
      userId: user.userId,
      roundId: id.data,
      failedOrderId: order.data,
      ideaId: idea.data,
      ...(shown?.success ? { shownTotalCents: shown.data } : {}),
      ...(shownMax !== undefined ? { shownMaxCents: shownMax } : {}),
      ...(shipTo ? { shipTo } : {}),
      overBudgetConfirmed: overOf(form),
    },
    { ...purchase, lookup, recordCost: costRecorder(createAdminClient) },
  );
  if (result.ok) revalidatePath(`/rounds/${id.data}`);
  return result;
}

/**
 * Fixing an address the store rejected for a gift going to you or elsewhere: places the held
 * gift at once with the corrected address. The address is never logged (E6).
 */
export async function fixAddressAction(roundId: string, form: FormData): Promise<FixAddressResult | { ok: false; error: "bad_form" | "session" | "zinc_off" }> {
  const id = RoundId.safeParse(roundId);
  if (!id.success) return { ok: false, error: "bad_form" };
  const user = await signedIn();
  if (!user) return { ok: false, error: "session" };
  const { purchase } = await buyingWiring(new Date(), process.env, { user_id: user.userId });
  if (!purchase) return { ok: false, error: "zinc_off" };
  const address = {
    firstName: field(form, "firstName") ?? "",
    lastName: field(form, "lastName") ?? "",
    line1: field(form, "line1") ?? "",
    line2: field(form, "line2") ?? "",
    city: field(form, "city") ?? "",
    state: field(form, "state") ?? "",
    zip: field(form, "zip") ?? "",
  };
  const result = await fixHeldAddress({ userId: user.userId, roundId: id.data, address }, purchase);
  revalidatePath(`/rounds/${id.data}`);
  return result;
}

// ─── a card (paying by card) ─────────────────────────────────────────────────

const CardFrom = z.union([
  z.literal("settings"),
  z.object({ roundId: z.uuid(), ideaIds: z.array(z.uuid()).max(50), failedOrderId: z.uuid().optional() }).strict(),
  z.object({ kind: z.literal("give") }).strict(),
  z.object({ kind: z.enum(["person", "ideas"]), personId: z.uuid() }).strict(),
]);

/**
 * "Add a card", "Change" and Settings' "Replace card": leaves for Stripe's card page, which comes
 * back to where the buyer started (a gift, Settings, Give, or a person's page or Gift ideas). It
 * never buys anything, and asks for no phone. The module checks the round, ideas, failed order or
 * person are this buyer's, that paying by card is on, and the day's limit on card-page visits.
 */
export async function startCardAction(from: unknown): Promise<StartCardResult> {
  const parsed = CardFrom.safeParse(from);
  if (!parsed.success) return { ok: false, error: "not_yours" };
  const user = await signedIn();
  if (!user) return { ok: false, error: "session" };
  const db = createAdminClient();
  try {
    const stripe = await stripeWiring(db);
    if (!stripe) return { ok: false, error: "unavailable" };
    // Stripe sends the buyer back to the host they're on (a preview, or local), else the site's own.
    const site = baseUrlFrom(await headers()) ?? siteUrl();
    const out = await startCardSession({ db, now: new Date(), stripe, siteUrl: site }, { userId: user.userId, from: parsed.data });
    if (typeof out === "string") return { ok: false, error: out };
    return { ok: true, url: out.url };
  } catch (error) {
    logEvent("card.start_failed", { user_id: user.userId, ...errorFields(error) });
    return { ok: false, error: "unavailable" };
  }
}

// ─── a failed gift's ways out ────────────────────────────────────────────────

/** "Pick a different gift" and "Remove this gift": drops the failed gift (dropFailedOrder says which way the round went). */
export async function pickAgainAction(roundId: string, orderId: string): Promise<PickAgainResult> {
  const id = RoundId.safeParse(roundId);
  const order = RoundId.safeParse(orderId);
  if (!id.success || !order.success) return { ok: false, error: "bad_form" };
  const user = await signedIn();
  if (!user) return { ok: false, error: "session" };
  const result = await dropFailedOrder({ userId: user.userId, roundId: id.data, orderId: order.data }, roundDbDeps(new Date()));
  if (result.ok) revalidatePath(`/rounds/${id.data}`);
  return result;
}

/**
 * "Skip <name>'s <occasion>": closes the round the way the hold emails' cancel link does
 * (cancel_held), through skipRound, which checks the round can be skipped first.
 */
export async function skipRoundAction(roundId: string, shownOrderIds: string[]): Promise<SkipResult> {
  const id = RoundId.safeParse(roundId);
  // An input bound, not a business limit: the page shows a round's failed gifts, a handful at most.
  const shown = z.array(z.uuid()).max(50).safeParse(shownOrderIds);
  if (!id.success || !shown.success) return { ok: false, error: "bad_form" };
  const user = await signedIn();
  if (!user) return { ok: false, error: "session" };
  const result = await skipRound({ userId: user.userId, roundId: id.data, shownOrderIds: shown.data }, roundDbDeps(new Date()));
  revalidatePath(`/rounds/${id.data}`);
  return result;
}

// ─── tracking ────────────────────────────────────────────────────────────────

/**
 * "Mark as arrived" on a shipped gift. The module refuses it while
 * order_tracking_enabled is off, and checks the order is the user's and this round's; the
 * delivered email goes once the round's last gift has arrived.
 */
export async function markArrived(roundId: string, orderId: string): Promise<{ ok: boolean }> {
  const id = RoundId.safeParse(roundId);
  const order = RoundId.safeParse(orderId);
  if (!id.success || !order.success) return { ok: false };
  const user = await signedIn();
  if (!user) return { ok: false };
  const db = createAdminClient();
  const result = await markGiftArrived(
    { userId: user.userId, roundId: id.data, orderId: order.data },
    {
      db,
      now: new Date(),
      setting: (key) => settingInt(db, key),
      tellDelivered: async (rid) => tellDelivered(rid, (await buyingWiring(new Date(), process.env, { user_id: user.userId })).engine),
    },
  );
  if (result.ok) revalidatePath(`/rounds/${id.data}`);
  return result;
}

// ─── how it went ─────────────────────────────────────────────────────────────

export type SaveReactionResult = { ok: true; complete: boolean } | { ok: false; reason: ReactionRefusal | "bad_form" | "session"; error: string };

const ReactionForm = z.object({
  rating: z.enum(RATINGS),
  // Only a bound on what we'll read, well above the real limit. The database checks the note
  // against reaction_note_max_chars (T23); setting that above this would need this raised too.
  note: z.string().max(2000),
});

/** One gift's answer and optional note. The module checks the order is the user's and has arrived. */
export async function saveReactionAction(orderId: string, form: FormData): Promise<SaveReactionResult> {
  const order = RoundId.safeParse(orderId);
  const parsed = ReactionForm.safeParse({ rating: field(form, "rating"), note: field(form, "note") ?? "" });
  if (!order.success || !parsed.success) return { ok: false, reason: "bad_form", error: "That didn't go through. Check your answer and try again." };
  const user = await signedIn();
  if (!user) return { ok: false, reason: "session", error: "Your session ended. Sign in again." };

  const result = await saveReaction(
    { userId: user.userId, orderId: order.data, rating: parsed.data.rating, note: parsed.data.note || null },
    roundDbDeps(new Date()),
  );
  if (!result.ok) return result;
  const { roundId, personId } = result;
  for (const path of [`/rounds/${roundId}`, `/rounds/${roundId}/reaction`, `/people/${personId}`, `/people/${personId}/gifts`]) revalidatePath(path);
  return { ok: true, complete: result.complete };
}
