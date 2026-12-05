// Approving picks and buying them at once (ALL-30 AC-16, ALL-32 Task 6, ALL-29): what
// the approval screen calls. It takes the round's lease, reads the round again under it
// (AC-9), writes one held order per pick with its cap (AC-15) and address snapshot (D38)
// through approve_round, then tries to place them. A crash anywhere after approve_round
// leaves the round needs_attention/retry for the next tick (review focus 6).
import { checkAddress, classifyTotal, isShippableAddress, type Address, type AddressDraft, type TaxSource } from "@gifts-af/core";
import { addMyAddressIfNone } from "@/lib/account-address";
import { errorFields, logEvent } from "@/lib/log";
import { repriceIdeas } from "../ideas/reprice";
import { hasPaidFeatures } from "../paid-features";
import { PHONE_REFUSED } from "../zinc/card-codes";
import type { DbDeps } from "../zinc/types";
import { capsForPayer, ideaTotalCents, pricePicksAt, readPayer, type Payer, type PricedPick } from "./payer";
import { EMAILED_REASONS, FAILURE_REASONS, placeRound, sequentialCaps } from "./place";
import {
  buyerAddress,
  claimRoundNow,
  concierge,
  readAccount,
  readIdeas,
  hasUntoldFailure,
  liveOrders,
  readRound,
  recipientAddress,
  roundGifts,
  savePersonAddress,
  setting,
  type Account,
  type AddressSnapshot,
  type AddressSource,
  type GiftRow,
  type PurchaseDeps,
  type RoundRow,
  withLease,
} from "./store";
import { destinationPlace, taxRateFor } from "./tax-rate";

/**
 * Where the gifts ship (AC-10, D38): the recipient (their shared address or the one saved on
 * the person, read again when placing), the buyer's own address, or another address, which
 * can be saved to the person too. An address on `recipient` or `buyer` was typed at the buy for
 * someone who had none: it ships there and is saved on the person, or to the buyer's Settings.
 */
export type ShipTo =
  | { kind: "recipient"; address?: AddressDraft }
  | { kind: "buyer"; address?: AddressDraft }
  | { kind: "other"; address: AddressDraft; saveToPerson: boolean };

export type ApproveInput = {
  userId: string;
  roundId: string;
  /** The picks; caps are given out in the ideas' rank order. */
  ideaIds: string[];
  giftMessage?: string;
  overBudgetConfirmed?: boolean;
  /** The recipient when left out. */
  shipTo?: ShipTo;
  /**
   * The "never more than" the page showed. Required for a card buyer: when today's is higher
   * (a fee or price changed since the page loaded), nothing is bought and the new one comes back.
   */
  shownMaxCents?: number;
};

export type ApproveError =
  | "not_found"
  | "busy"
  | "not_allowed"
  | "bad_ideas"
  | "needs_confirmation"
  | "over_budget"
  | "gift_message_too_long"
  | "no_address"
  | "claimed"
  | "not_open"
  /** A picked idea isn't on offer any more: "None of these" or another purchase replaced it (AC-12b). */
  | "replaced"
  /** A list gift whose list the buyer can no longer see (AC-30a). */
  | "not_shared"
  /** A list gift already on another of the buyer's live orders (AC-30). */
  | "already_bought"
  /** A pick is on one of this round's live orders already: a second tab after the buy went through. */
  | "already_ordered"
  /** A card buyer's most-they-can-pay is higher than the page showed, or the fees changed meanwhile. */
  | "price_changed"
  /** A card buyer with no saved card or phone. */
  | "no_card"
  /** Paying by card is switched off (connect_enabled). */
  | "connect_off";

/**
 * One gift of several. `reason`: what it's held for or why it failed; for an ordered one, how
 * far it has got ("shipped", "delivered"), else null. One sent to Zinc that nothing has confirmed
 * yet is `held` with `unconfirmed`: it may or may not have been ordered. A store failure the
 * store refused for the phone reads `invalid_phone_number` (a failure code, not a failure type),
 * so the pages can word it.
 */
export type GiftOutcome ={ orderId: string; title: string; status: "ordered" | "held" | "failed"; reason: string | null };

/**
 * `held`: waiting (on funds, setup, an address, our switch, or a retry); `failed`: it needs
 * the buyer (price_up, out_of_stock, too_late, failed). `reason` is the round's attention_reason.
 * A round has one status and one reason however many gifts it has, so when they came to
 * different things `gifts` says what happened to each; "unknown" when that couldn't be read.
 */
export type ApproveResult =
  | { ok: true; status: "ordered" | "held" | "failed"; reason: string | null; gifts?: GiftOutcome[] | "unknown" }
  /** `neverMoreThanCents`: with price_changed, today's figure, when it's known. */
  | { ok: false; error: ApproveError; neverMoreThanCents?: number };

/**
 * Each pick's price cap, and the most the wallet can be charged for them all (caps plus
 * fees, "never more than"). `committedCents` is what the round's other live orders already
 * hold (committedSpendCents); the budget check counts it with the picks. Shared by
 * approveAndBuy, replaceFailedOrder and the confirm page. `pickCaps`, in the same units as
 * `totals`, is each pick's own tighter cap when the caller has one (capsForPayer, for a card
 * buyer); the budget only ever lowers it.
 */
export function capsFor(
  round: Pick<RoundRow, "budget_cents">,
  totals: number[],
  account: Pick<Account, "over_budget_pct">,
  confirmed: boolean,
  settings: { feeCents: number; marginPct: number },
  committedCents: number,
  pickCaps?: number[],
): { caps: number[]; neverMoreThanCents: number } | ApproveError {
  const spend = committedCents + totals.reduce((a, b) => a + b, 0);
  const fit = classifyTotal(spend, round.budget_cents, account.over_budget_pct);
  if (fit === "dropped") return "over_budget";
  if (fit === "over" && !confirmed) return "needs_confirmation";
  // Within the budget, the budget is room, not the cap: each pick is still capped at its own total
  // plus the margin (maxPriceCents), or tighter by `pickCaps`. Confirmed over it (or no budget), the
  // ceiling is the spend itself, so each pick stays at its own total.
  const ceilingCents = fit === "within" ? (round.budget_cents ?? spend) : spend;
  try {
    const caps = sequentialCaps(
      totals.map((t, i) => ({ totalCents: t, feeCents: settings.feeCents, ...(pickCaps ? { capCents: pickCaps[i] } : {}) })),
      { ceilingCents, budgetCents: round.budget_cents, committedCents, marginPct: settings.marginPct },
    );
    return { caps, neverMoreThanCents: caps.reduce((sum, cap) => sum + cap + settings.feeCents, 0) };
  } catch (e) {
    if (e instanceof RangeError) return "over_budget";
    throw e;
  }
}

/** An order's destination, as approve_round and replace_failed_order take it. */
export type Destination = {
  ship_to: "recipient" | "buyer" | "other";
  address_source: AddressSource;
  /** The list owner whose shared address it is, read with it (T88); null for any other address. */
  address_owner_id: string | null;
  address: AddressSnapshot;
  /** Saved to the person once the order is written (AC-10). */
  saveToPerson?: Address;
  /**
   * Typed for a person who had no address: saved to them once the order is written, but only while
   * they still have none, so one saved meanwhile (another tab) is never overwritten.
   */
  saveToPersonIfNone?: Address;
  /** Saved to the buyer's Settings once the order is written, unless Settings has one by then. */
  saveToBuyer?: Address;
};

export function typedSnapshot(a: Address): AddressSnapshot {
  return {
    recipient_first_name: a.firstName,
    recipient_last_name: a.lastName,
    address_line1: a.line1,
    address_line2: a.line2,
    city: a.city,
    state: a.state,
    zip: a.zip,
    country: "US",
    phone: null,
  };
}

/** Where a ShipTo goes, read now; null when there's no usable address. */
export async function destinationFor(deps: DbDeps, userId: string, personId: string, shipTo: ShipTo): Promise<Destination | null> {
  if (shipTo.kind === "recipient" && shipTo.address) {
    const checked = checkAddress(shipTo.address);
    if (!checked.ok) return null;
    // A list owner's shared address decides where their gifts go (T61, T88), and placing would
    // ship there, not to what was typed; so a typed one is refused rather than saved under it.
    const now = await recipientAddress(deps, personId);
    if (!now || now.source === "shared") return null;
    // Recorded as the person's, so placing reads it back from them and a rejected address is
    // held and fixed like any of theirs.
    return { ship_to: "recipient", address_source: "own", address_owner_id: null, address: typedSnapshot(checked.value), saveToPersonIfNone: checked.value };
  }
  if (shipTo.kind === "buyer" && shipTo.address) {
    const checked = checkAddress(shipTo.address);
    if (!checked.ok) return null;
    // Placed from this snapshot, so it ships here even when Settings keeps an older address.
    return { ship_to: "buyer", address_source: "own", address_owner_id: null, address: typedSnapshot(checked.value), saveToBuyer: checked.value };
  }
  if (shipTo.kind === "recipient") {
    const a = await recipientAddress(deps, personId);
    return a && isShippableAddress(a.draft) ? { ship_to: "recipient", address_source: a.source, address_owner_id: a.ownerId, address: a.snapshot } : null;
  }
  if (shipTo.kind === "buyer") {
    const a = await buyerAddress(deps, userId);
    return a && isShippableAddress(a.draft) ? { ship_to: "buyer", address_source: "own", address_owner_id: null, address: a.snapshot } : null;
  }
  const checked = checkAddress(shipTo.address);
  if (!checked.ok) return null;
  const a = checked.value;
  // Saved on a person whose list owner shares an address, it would never be used (T61). The read
  // only decides the save, so when it fails the gift still goes and nothing is saved.
  let keep = false;
  if (shipTo.saveToPerson) {
    try {
      keep = (await recipientAddress(deps, personId))?.source !== "shared";
    } catch (e) {
      logEvent("order.person_address_not_saved", { user_id: userId, person_id: personId, ...errorFields(e) });
    }
  }
  return { ship_to: "other", address_source: "own", address_owner_id: null, address: typedSnapshot(a), ...(keep ? { saveToPerson: a } : {}) };
}

/**
 * Saves the address the buyer gave, after the order is written and before it's placed; a failure
 * never undoes the order. A person's that fails leaves them without one, so placing holds the gift
 * for an address and the buyer is told. Settings is only ever filled, never overwritten.
 */
export async function saveDestination(deps: PurchaseDeps, userId: string, personId: string, d: Destination, ids: Record<string, string>): Promise<void> {
  const toPerson = d.saveToPerson ?? d.saveToPersonIfNone;
  if (toPerson) {
    let saved = false;
    try {
      if (d.saveToPerson) {
        // "Another address", saved to the person: the buyer chose to replace theirs.
        await savePersonAddress(deps, userId, personId, d.saveToPerson);
        saved = true;
      } else {
        saved = await savePersonAddressIfNone(deps, userId, personId, toPerson);
        // Placing reads the person now (D38), so the gift goes to the address they have.
        if (!saved) logEvent("order.person_address_kept", { ...ids, person_id: personId });
      }
    } catch (e) {
      logEvent("order.address_save_failed", { ...ids, to: "person", ...errorFields(e) });
    }
    // The person's other open ideas now price at the new address. It never throws, and the
    // bought ones are already selected, so it can't touch their totals or caps.
    if (saved) await repriceIdeas(deps, { userId, personId });
  }
  if (d.saveToBuyer) {
    let saved: "saved" | "kept" | "failed";
    let why: ReturnType<typeof errorFields> = {};
    try {
      saved = await addMyAddressIfNone(deps.db, userId, d.saveToBuyer, deps.now);
    } catch (e) {
      saved = "failed";
      why = errorFields(e);
    }
    if (saved === "kept") logEvent("order.buyer_address_kept", ids);
    if (saved === "failed") logEvent("order.address_save_failed", { ...ids, to: "buyer", ...why });
  }
}

const PERSON_ADDRESS = ["recipient_first_name", "recipient_last_name", "address_line1", "address_line2", "city", "state", "zip", "country"] as const;

/**
 * Saves a typed address on the person only while they still have no shippable one of their own and
 * no list owner shares one: the update matches the row as it was read, so a save landing in
 * between finds it changed and keeps the other. True when saved.
 */
async function savePersonAddressIfNone(deps: DbDeps, userId: string, personId: string, a: Address): Promise<boolean> {
  const now = await recipientAddress(deps, personId);
  if (!now || now.source === "shared" || isShippableAddress(now.draft)) return false;
  const read = await deps.db.from("people").select(PERSON_ADDRESS.join(", ")).eq("id", personId).eq("user_id", userId).is("deleted_at", null).maybeSingle();
  if (read.error) throw new Error(`Reading the person's address failed: ${read.error.message}`);
  if (!read.data) return false;
  const was = read.data as unknown as Record<(typeof PERSON_ADDRESS)[number], string | null>;
  let update = deps.db
    .from("people")
    .update({
      recipient_first_name: a.firstName,
      recipient_last_name: a.lastName,
      address_line1: a.line1,
      address_line2: a.line2,
      city: a.city,
      state: a.state,
      zip: a.zip,
      country: "US",
      address_checked_at: deps.now.toISOString(),
    })
    .eq("id", personId)
    .eq("user_id", userId)
    .is("deleted_at", null);
  for (const k of PERSON_ADDRESS) update = was[k] === null ? update.is(k, null) : update.eq(k, was[k]);
  const { data, error } = await update.select("id");
  if (error) throw new Error(`Saving the person's address failed: ${error.message}`);
  return (data ?? []).length > 0;
}

/**
 * What a new order says about money, as approve_round and replace_failed_order take it. A wallet
 * order sends the wallet fee, as before; a card order sends the fee inputs the buyer was shown,
 * which the SQL checks against today's settings and saves, working out max_charge_cents itself.
 */
export function moneyFields(p: Payer, maxPriceCents: number): Record<string, number> {
  if (p.mode === "zinc_wallet") return { max_price_cents: maxPriceCents, fee_cents: p.feeCents };
  return {
    max_price_cents: maxPriceCents,
    margin_cents: p.fees.marginCents,
    zinc_fee_cents: p.fees.zincFeeCents,
    card_fee_bps: p.fees.cardFeeBps,
    card_fee_fixed_cents: p.fees.cardFeeFixedCents,
  };
}

/**
 * A card buyer's "never more than", checked against what the page showed: price_changed with
 * today's figure when it's higher or wasn't shown. Null when it's fine, and always for a wallet.
 */
export function shownTooLow(p: Payer, neverMoreThanCents: number, shownMaxCents: number | undefined): { ok: false; error: "price_changed"; neverMoreThanCents: number } | null {
  if (p.mode === "zinc_wallet") return null;
  if (shownMaxCents !== undefined && neverMoreThanCents <= shownMaxCents) return null;
  return { ok: false, error: "price_changed", neverMoreThanCents };
}

/** The card refusals both functions raise (check_card_order); fees_changed reads as price_changed. */
export const CARD_REFUSALS: Record<string, ApproveError> = { fees_changed: "price_changed", no_card: "no_card", connect_off: "connect_off" };

/** approve_round's and replace_failed_order's refusals: the word after "<fn>: ". */
export function refusalOf(message: string, fn: string): string {
  return message.startsWith(`${fn}: `) ? message.slice(fn.length + 2) : "";
}

/**
 * Why a buyer without paid features can't buy now: a card buyer who may add a card (the concierge
 * open to them, the rule cardVisitAllowed uses without paid features) is asked to (no_card), since
 * saving one turns paid features on; anyone else isn't allowed, as before the concierge opened.
 */
export async function notPaidError(deps: DbDeps, userId: string): Promise<"no_card" | "not_allowed"> {
  const [payer, open] = await Promise.all([readPayer(deps, userId), setting(deps, "concierge_open")]);
  return payer.mode === "connect" && open === 1 ? "no_card" : "not_allowed";
}

/** A pick already on one of the round's live orders (not a failure to fix): the buy went through in another tab. */
async function alreadyOrdered(deps: PurchaseDeps, roundId: string, ideaIds: string[]): Promise<boolean> {
  return (await liveOrders(deps, roundId)).some((o) => o.status !== "failed" && ideaIds.includes(o.idea_id));
}

export async function approveAndBuy(input: ApproveInput, deps: PurchaseDeps): Promise<ApproveResult> {
  const { userId, roundId, ideaIds } = input;
  const ids = { round_id: roundId, user_id: userId };
  if (ideaIds.length === 0 || new Set(ideaIds).size !== ideaIds.length) return { ok: false, error: "bad_ideas" };
  const giftMessage = input.giftMessage?.trim() || null;
  if (giftMessage && giftMessage.length > (await setting(deps, "zinc_gift_message_max_chars"))) {
    return { ok: false, error: "gift_message_too_long" };
  }

  // Only the buyer's own round is ever leased.
  const owned = await readRound(deps, roundId);
  if (!owned || owned.user_id !== userId) return { ok: false, error: "not_found" };

  // 1. The lease: a double tap or a second tab gets busy. A round that's generating again
  //    after "None of these" can't be leased; its rejected ideas say they were replaced.
  const lock = await claimRoundNow(deps, roundId);
  if (!lock) {
    // Ordered already, so the round can't be leased any more. One whose lease someone holds (a
    // double tap while the first buy is placing) stays busy.
    const now = await readRound(deps, roundId);
    const leased = now?.locked_until != null && Date.parse(now.locked_until) > deps.now.getTime();
    if (!leased && (await alreadyOrdered(deps, roundId, ideaIds))) return { ok: false, error: "already_ordered" };
    const ideas = await readIdeas(deps, ideaIds);
    const stale = [...ideas.values()].some((i) => i.round_id === roundId && i.status === "rejected");
    return { ok: false, error: stale ? "replaced" : "busy" };
  }

  const refused = await withLease(deps, roundId, lock, async (): Promise<ApproveResult | null> => {
    // 2. Paid features, then the round as it is now, under the lease (AC-9).
    if (!(await hasPaidFeatures(deps.db, userId))) return { ok: false, error: await notPaidError(deps, userId) };
    const round = await readRound(deps, roundId);
    if (!round || round.user_id !== userId) return { ok: false, error: "not_found" };
    const ideas = await readIdeas(deps, input.ideaIds);
    if (input.ideaIds.some((id) => ideas.get(id)?.round_id !== roundId)) return { ok: false, error: "bad_ideas" };
    if (await alreadyOrdered(deps, roundId, input.ideaIds)) return { ok: false, error: "already_ordered" };
    if (input.ideaIds.some((id) => ideas.get(id)!.status !== "proposed")) return { ok: false, error: "replaced" };
    if (round.status !== "awaiting_approval") return { ok: false, error: "not_open" };
    // Rank order, which placeRound's cap re-check uses too.
    const picks = [...input.ideaIds].sort((a, b) => ideas.get(a)!.rank - ideas.get(b)!.rank);
    const account = await readAccount(deps, userId);
    if (!account) return { ok: false, error: "not_allowed" };

    // 3. Where it ships (AC-10), read before the pricing, since a card buyer's tax depends on it.
    //    An address typed for the person while one they can ship to was saved meanwhile (another
    //    tab) would overwrite it, so it's a "try again": the page re-reads and shows the one on file.
    const shipTo = input.shipTo ?? { kind: "recipient" };
    if (shipTo.kind === "recipient" && shipTo.address) {
      const now = await recipientAddress(deps, round.person_id);
      if (now?.source === "own" && isShippableAddress(now.draft)) {
        logEvent("order.approve_refused", { ...ids, reason: "address_on_file" });
        return { ok: false, error: "busy" };
      }
    }
    const dest = await destinationFor(deps, userId, round.person_id, shipTo);
    if (!dest) return { ok: false, error: "no_address" };

    // 4. The budget check and the caps (AC-6, AC-7, AC-15), on what each gift costs this buyer.
    //    A card buyer's whole charge, fee included (AC-5), re-priced at the destination's tax rate
    //    the same way the buy screen's quote is, so the figure checked is the one shown and the
    //    card hold equals it. A wallet buyer buys at the saved estimate.
    const payer = await readPayer(deps, userId);
    let priced: PricedPick[] | null = null;
    let taxSource: TaxSource | null = null;
    if (payer.mode === "connect") {
      const rate = await taxRateFor(deps, userId, destinationPlace(dest));
      priced = pricePicksAt(
        picks.map((id) => ideas.get(id)!),
        rate.bps,
        payer.fees,
      );
      taxSource = rate.source;
    }
    const totals = priced ? priced.map((p) => p.chargeCents) : picks.map((id) => ideaTotalCents(ideas.get(id)!, payer));
    const fit = capsForPayer(round, totals, account, input.overBudgetConfirmed === true, payer, deps.settings.marginPct, 0);
    if (typeof fit === "string") return { ok: false, error: fit };
    const changed = shownTooLow(payer, fit.neverMoreThanCents, input.shownMaxCents);
    if (changed) {
      logEvent("order.approve_refused", { ...ids, reason: "price_changed" });
      return changed;
    }

    const { error } = await concierge(deps).rpc("approve_round", {
      p_round_id: roundId,
      p_user_id: userId,
      p_lock: lock,
      p_orders: picks.map((id, i) => ({
        idea_id: id,
        ...moneyFields(payer, fit.caps[i]),
        // Saved on the idea with the order, so placing's cap re-check works from the same figures
        // and can't shrink the cap. approve_round refuses them if they don't add up.
        ...(priced ? { est_tax_cents: priced[i].taxCents, goods_cents: priced[i].goodsCents, est_total_cents: priced[i].estTotalCents } : {}),
        gift_message: giftMessage,
        ship_to: dest.ship_to,
        address_source: dest.address_source,
        address_owner_id: dest.address_owner_id,
        address: dest.address,
      })),
    });
    if (error) {
      if (error.code !== "P0001") throw new Error(`Approving the round failed: ${error.message}`);
      const refusal = refusalOf(error.message, "approve_round");
      // The refusal word only: approve_round's messages carry no personal data (E6).
      logEvent("order.approve_refused", { ...ids, reason: refusal });
      if (refusal === "claimed" || refusal === "replaced" || refusal === "not_shared" || refusal === "already_bought") {
        return { ok: false, error: refusal };
      }
      if (CARD_REFUSALS[refusal]) return { ok: false, error: CARD_REFUSALS[refusal] };
      // The idea changed under the re-priced totals (its price or the fee in its total): the
      // figures shown are stale, so the page asks again.
      if (refusal === "bad totals") return { ok: false, error: "price_changed" };
      // Another tab or the tick took the lease in between.
      if (refusal === "lease not held") return { ok: false, error: "busy" };
      // The person was relinked after the address was read (T88). Trying again reads the
      // address afresh, so it's a "try again", not a missing address.
      if (refusal === "address changed") return { ok: false, error: "busy" };
      return { ok: false, error: "not_open" };
    }
    // The rate's source only, never the place it was read for (E6).
    logEvent("order.approved", { ...ids, orders: picks.length, ...(taxSource ? { tax_source: taxSource } : {}) });
    await saveDestination(deps, userId, round.person_id, dest, ids);

    // 5. Place them now.
    await placeRound(roundId, lock, deps);
    return null;
  });
  if (refused) return refused;
  return tellCustomer(deps, roundId, ids, ideaIds.length > 1);
}

/**
 * The customer is always told: an emailed hold's notice is unsent (next_action_at = now)
 * and a failure needs them, so the engine takes the round straight away. A paused,
 * not_allowed or retry hold waits for the tick, with no email.
 * A failure no longer always shows in the reason (a hold outranks it, ALL-116), so the
 * round's untold failures are read too. `several`: the round has more than one gift, so its one
 * status and reason can't speak for them all.
 */
export async function tellCustomer(deps: PurchaseDeps, roundId: string, ids: Record<string, string>, several: boolean): Promise<ApproveResult> {
  const after = await readRound(deps, roundId);
  const reason = after?.attention_reason ?? null;
  const untold = after?.status === "needs_attention" && (await hasUntoldFailure(deps, roundId));
  const failed = after?.status === "needs_attention" && (untold || (reason !== null && FAILURE_REASONS.includes(reason)));
  if (after?.status === "needs_attention" && (failed || (reason !== null && EMAILED_REASONS.includes(reason)))) {
    try {
      await deps.advanceRound(roundId);
    } catch (e) {
      // The tick tells them instead.
      logEvent("order.hold_notice_deferred", { ...ids, ...errorFields(e) });
    }
  }
  const status = after?.status === "ordered" ? "ordered" : failed ? "failed" : "held";
  const round: Extract<ApproveResult, { ok: true }> = { ok: true, status, reason: status === "ordered" ? null : reason };
  if (several) return giftOutcomes(deps, roundId, round, ids);
  // A card that couldn't be charged, or a phone Zinc refused, leaves the round's reason a plain
  // "failed"; the gift's own reason says which, so the page never blames the store.
  if (status === "failed") {
    const one = await giftOutcomes(deps, roundId, round, ids);
    if (one.ok && one.gifts === undefined && (one.reason === "card_needed" || one.reason === PHONE_REFUSED)) return one;
  }
  return round;
}

function outcomeOfGift(o: GiftRow): GiftOutcome {
  const gift = { orderId: o.id, title: o.title };
  // A phone Zinc refused is a plain store failure with its own words (the reason is what the pages word).
  if (o.status === "failed" && o.failure_type === "failed" && o.failure_code === PHONE_REFUSED) return { ...gift, status: "failed", reason: PHONE_REFUSED };
  if (o.status === "failed") return { ...gift, status: "failed", reason: o.failure_type };
  if (o.status === "held") return { ...gift, status: "held", reason: o.hold_reason };
  // Placing without Zinc's own id: the send timed out, so nobody knows yet.
  if (o.status === "unconfirmed" || (o.status === "placing" && o.provider_order_id === null)) {
    return { ...gift, status: "held", reason: "unconfirmed" };
  }
  return { ...gift, status: "ordered", reason: o.status === "shipped" || o.status === "delivered" ? o.status : null };
}

/**
 * What one order came to, read after the buyer was told: a list-bought gift reports its own
 * outcome, whatever the round's other gifts are doing (T104). Never throws: the order is saved,
 * so a failed read must not look like a failed purchase; it reads as held, unconfirmed.
 */
export async function orderOutcome(deps: PurchaseDeps, roundId: string, orderId: string): Promise<GiftOutcome> {
  try {
    const gift = (await roundGifts(deps, roundId)).find((g) => g.id === orderId);
    if (gift) return outcomeOfGift(gift);
  } catch (e) {
    logEvent("order.gift_outcomes_failed", { round_id: roundId, order_id: orderId, ...errorFields(e) });
  }
  return { orderId, title: "gift", status: "held", reason: "unconfirmed" };
}

/**
 * The result with what each gift came to, read after the buyer was told. Never throws: the
 * orders are saved, so a failed read must not look like a failed purchase.
 */
async function giftOutcomes(
  deps: PurchaseDeps,
  roundId: string,
  round: Extract<ApproveResult, { ok: true }>,
  ids: Record<string, string>,
): Promise<ApproveResult> {
  let gifts: GiftOutcome[];
  try {
    gifts = (await roundGifts(deps, roundId)).map(outcomeOfGift);
  } catch (e) {
    logEvent("order.gift_outcomes_failed", { ...ids, ...errorFields(e) });
    return { ...round, gifts: "unknown" };
  }
  if (gifts.length === 0) return round;
  if (gifts.every((g) => g.status === "ordered")) return { ok: true, status: "ordered", reason: null };
  // The others went meanwhile (cancelled, or sorted out in another tab): the one left speaks.
  if (gifts.length === 1) return { ok: true, status: gifts[0].status, reason: gifts[0].reason };
  return { ...round, gifts };
}
