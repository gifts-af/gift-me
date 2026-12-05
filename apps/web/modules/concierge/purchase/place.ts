// Placing approved gifts from the user's own Zinc wallet (ALL-32 Task 6, ALL-30
// AC-17 to AC-21). Never over the cap, never twice, never after the round closed:
//
// - placeRound runs with the round's lease held, and never writes round status.
//   Every write goes through the money-path SQL, which locks the round row and
//   lets reconcile_round decide the status (plan, "How reconcile_round decides").
// - begin_placing is the last word under the lock: it re-checks everything and
//   flips held → placing (committed) before any POST.
// - An order whose POST outcome isn't known stays placing; the sweep looks it
//   up at Zinc and never resends (owner, 2026-11-06).
//
// Everything arrives through `deps` (E3). Events carry ids and cents only (E6).
import {
  approvalCeilingCents,
  cardPickCapCents,
  chargeCents,
  committedSpendCents,
  goodsCapCents,
  ideaArrivesInTime,
  isShippableAddress,
  listBuyCapCents,
  maxPriceCents,
  PLACEABLE_HOLDS,
  shortfallCents,
  type AttentionReason,
  type CommittedOrder,
} from "@gifts-af/core";
import { errorFields, logEvent } from "@/lib/log";
import { hasPaidFeatures } from "../paid-features";
import { getWallet } from "../zinc/account";
import { failureTypeFor, isAccountCode, PHONE_REFUSED } from "../zinc/card-codes";
import { ZincError } from "../zinc/client";
import { alertIfOver, findOrderByReference, placedPrice, type ConnectKey } from "../zinc/orders";
import { placeWithRetry } from "../zinc/retry";
import type { ZincAddress, ZincPayment } from "../zinc/types";
import { savedFees } from "./payer";
import {
  claimRoundNow,
  concierge,
  fail,
  liveOrders,
  readAccount,
  readIdeas,
  readKey,
  readRound,
  recipientAddress,
  roundRpc,
  roundStillWanted,
  savedSnapshots,
  scheduleSettings,
  setting,
  type AddressSnapshot,
  type OrderRow,
  type PurchaseDeps,
  type RoundRow,
  withLease,
  zincKeyFor,
} from "./store";

export type PlaceOutcome = "ordered" | "held" | "not_ready";

/** Hold reasons the customer is emailed about at once (reconcile_round rule 5). */
export const EMAILED_REASONS: readonly string[] = ["funds", "setup", "address", "unconfirmed"];
/** Failures that need the buyer (reconcile_round's failed row); the customer is always told. */
export const FAILURE_REASONS: readonly string[] = ["price_up", "out_of_stock", "too_late", "failed"];

const dayOf = (d: Date) => d.toISOString().slice(0, 10);

function outcomeOf(status: string | null): PlaceOutcome {
  if (status === "ordered") return "ordered";
  if (status === "needs_attention") return "held";
  return "not_ready";
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Each pick's max_price, in order: earlier picks' caps and fees count as committed,
 * later picks' approved totals are held back (AC-15), so together they never pass the
 * ceiling. Throws RangeError when there's no room (maxPriceCents). A pick's `capCents`, when
 * given, is a tighter cap of its own (a card buyer's price plus the margin, fee included), and
 * the tighter cap is what counts as committed for the picks after it.
 */
export function sequentialCaps(
  picks: { totalCents: number; feeCents: number; capCents?: number }[],
  p: { ceilingCents: number; budgetCents: number | null; committedCents: number; marginPct: number },
): number[] {
  let committed = p.committedCents;
  return picks.map((pick, i) => {
    const reserved = picks.slice(i + 1).reduce((sum, x) => sum + x.totalCents, 0);
    const byBudget = maxPriceCents({
      ceilingCents: p.ceilingCents,
      budgetCents: p.budgetCents,
      committedCents: committed,
      reservedCents: reserved,
      feeCents: pick.feeCents,
      pickTotalCents: pick.totalCents,
      marginPct: p.marginPct,
    });
    const cap = pick.capCents === undefined ? byBudget : Math.min(byBudget, pick.capCents);
    committed += cap + pick.feeCents;
    return cap;
  });
}

/** An order as the budget math counts it (committedSpendCents). */
export function asCommitted(o: OrderRow): CommittedOrder {
  const status = (o.status === "unconfirmed" ? "placing" : o.status) as CommittedOrder["status"];
  return { id: o.id, status, maxPriceCents: o.max_price_cents, finalTotalCents: o.total_cents, feeCents: o.fee_cents };
}

type CapIdeas = Map<string, { goods_cents: number | null; est_total_cents: number }>;

/**
 * min(saved, recomputed) for each held order (AC-21); the saved cap when the recompute can't be
 * made. A card order is re-checked on whole charges worked out with the fees it was approved
 * with, never today's (AC-15), then turned back into a goods cap. A list-bought order has its own
 * budget (T104): its estimate plus the margin, never above the most it was approved to charge,
 * with no round budget; round orders count only each other (capOrders), so neither kind
 * squeezes the other.
 */
export function recheckedCaps(
  r: RoundRow,
  held: OrderRow[],
  all: OrderRow[],
  ideas: CapIdeas,
  overBudgetPct: number,
  marginPct: number,
): number[] {
  const caps = held.map((o) => o.max_price_cents);
  const roundHeld = held.filter((o) => !o.list_buy);
  const roundCaps = roundHeld.length > 0 ? roundRecheckedCaps(r, roundHeld, all.filter((o) => !o.list_buy), ideas, overBudgetPct, marginPct) : [];
  let n = 0;
  return held.map((o, i) => (o.list_buy ? listBuyRecheckedCap(r, o, ideas, marginPct) : (roundCaps[n++] ?? caps[i])));
}

/** A list-bought order's cap re-checked on its own: never above its saved cap or its approved charge. */
function listBuyRecheckedCap(r: RoundRow, o: OrderRow, ideas: CapIdeas, marginPct: number): number {
  const saved = o.max_price_cents;
  try {
    const idea = ideas.get(o.idea_id);
    if (!idea) throw new RangeError("No idea");
    if (o.funding_mode !== "connect") {
      return Math.min(saved, listBuyCapCents({ totalCents: idea.est_total_cents, feeCents: o.fee_cents, marginPct, shownCapCents: saved }));
    }
    if (idea.goods_cents === null || o.max_charge_cents === null) throw new RangeError("No goods total or charge cap");
    const fees = savedFees(o);
    const total = chargeCents(idea.goods_cents, fees);
    const charge = Math.min(listBuyCapCents({ totalCents: total, feeCents: 0, marginPct, shownCapCents: o.max_charge_cents }), cardPickCapCents(total, fees, marginPct));
    return Math.min(saved, goodsCapCents(charge, fees));
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    logEvent("order.cap_recheck_failed", { round_id: r.id, user_id: r.user_id, order_id: o.id });
    return saved;
  }
}

/** The round's own orders, re-checked together against the round's budget. */
function roundRecheckedCaps(
  r: RoundRow,
  held: OrderRow[],
  all: OrderRow[],
  ideas: CapIdeas,
  overBudgetPct: number,
  marginPct: number,
): number[] {
  const saved = held.map((o) => o.max_price_cents);
  try {
    const card = (o: OrderRow) => o.funding_mode === "connect";
    const totalOf = (o: OrderRow): number => {
      const idea = ideas.get(o.idea_id);
      if (!idea) return 0;
      if (!card(o)) return idea.est_total_cents;
      // No goods saved: nothing to recompute from, so the saved cap stands.
      if (idea.goods_cents === null) throw new RangeError("No goods total");
      return chargeCents(idea.goods_cents, savedFees(o));
    };
    const heldIds = held.map((o) => o.id);
    // The approval was checked (and any over-budget confirmed) when it was made.
    const ceiling = approvalCeilingCents(all.map(totalOf), r.budget_cents, overBudgetPct, true);
    if (ceiling === null) throw new RangeError("No ceiling");
    const fresh = sequentialCaps(
      // A card order's fee_cents is its whole fee at the cap, so committed spend counts whole charges,
      // and each card order keeps its own cap (price plus margin, fee at that price, T109), as at
      // approval, so an earlier pick never takes room a later one was approved with.
      held.map((o) => {
        const totalCents = totalOf(o);
        if (!card(o)) return { totalCents, feeCents: o.fee_cents };
        return { totalCents, feeCents: 0, capCents: cardPickCapCents(totalCents, savedFees(o), marginPct) };
      }),
      {
        ceilingCents: ceiling,
        budgetCents: r.budget_cents,
        committedCents: committedSpendCents(all.map(asCommitted), heldIds),
        marginPct,
      },
    );
    return saved.map((s, i) => Math.min(s, card(held[i]) ? goodsCapCents(fresh[i], savedFees(held[i])) : fresh[i]));
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    // Never above what the buyer approved: the saved cap stands.
    logEvent("order.cap_recheck_failed", { round_id: r.id, user_id: r.user_id });
    return saved;
  }
}

function toZincAddress(a: AddressSnapshot): ZincAddress {
  return {
    firstName: a.recipient_first_name,
    lastName: a.recipient_last_name,
    line1: a.address_line1,
    line2: a.address_line2,
    city: a.city,
    state: a.state,
    postalCode: a.zip,
    country: a.country,
  };
}

type Result = {
  order_id: string;
  outcome: "sent" | "insufficient" | "unsent" | "paused" | "rejected" | "unknown";
  provider_order_id?: string;
  available_cents?: number;
  failure_type?: string;
};

/**
 * Places a round's held orders. The caller holds the lease (`lock`) and releases it.
 * "not_ready" when the round isn't one to place now (nothing is written then).
 */
export async function placeRound(
  roundId: string,
  lock: Date | string,
  deps: PurchaseDeps,
  opts: {
    deadlineMs?: number;
    address?: boolean;
    /**
     * The address the buyer just corrected for these orders going to them or elsewhere: used only
     * for one of them that has no saved snapshot (the replacement a rejected address leaves), never
     * over a snapshot and never for any other order.
     */
    fixedAddress?: { orderIds: string[]; address: AddressSnapshot };
  } = {},
): Promise<PlaceOutcome> {
  const lockIso = typeof lock === "string" ? lock : lock.toISOString();
  const today = dayOf(deps.now);
  const r = await readRound(deps, roundId);
  if (
    !r ||
    !r.locked_until ||
    new Date(r.locked_until).getTime() !== new Date(lockIso).getTime() ||
    r.status !== "needs_attention" ||
    // An address hold is placed only when that person's address was just saved (`address`).
    !(PLACEABLE_HOLDS.includes(r.attention_reason as AttentionReason) || (opts.address === true && r.attention_reason === "address")) ||
    r.closed_at !== null ||
    !(today < r.ship_by_deadline) ||
    !(await roundStillWanted(deps, r))
  ) {
    return "not_ready";
  }
  const ids = { round_id: r.id, user_id: r.user_id };
  const all = await liveOrders(deps, roundId);
  if (!all.some((o) => o.status === "held")) return "not_ready";
  // In the ideas' rank order, the same order approval gave out the caps in.
  const roundIdeas = await readIdeas(deps, all.map((o) => o.idea_id));
  const rank = (ideaId: string) => roundIdeas.get(ideaId)?.rank ?? Number.MAX_SAFE_INTEGER;
  all.sort((a, b) => rank(a.idea_id) - rank(b.idea_id));
  const held = all.filter((o) => o.status === "held");
  // A round's held orders share one way of paying (begin_placing raises on a mix).
  const card = held[0].funding_mode === "connect";

  // 1. Gates, before any Zinc call: the kill switch, a card order's card, paid features, setup.
  const gate = async (reason: "paused" | "not_allowed" | "setup") =>
    outcomeOf(await roundRpc(deps, "gate_held_orders", { p_round_id: roundId, p_reason: reason }));
  if ((await setting(deps, "zinc_ordering_enabled")) !== 1) {
    logEvent("order.paused", ids);
    return gate("paused");
  }
  if (card && (await setting(deps, "connect_enabled")) !== 1) {
    logEvent("order.paused", { ...ids, reason: "connect_off" });
    return gate("paused");
  }
  const account = await readAccount(deps, r.user_id);
  // A card order is only sent on the card it was approved with. Checked before paid features:
  // removing the card also ends them, and the gift should end card_needed (Buy again with a
  // card), not sit held as not_allowed. begin_placing checks the same under the round's lock.
  if (card) {
    let ended: string | null = null;
    for (const o of held) {
      if (o.payment_method_id === (account?.stripe_payment_method_id ?? null)) continue;
      ended = await roundRpc(deps, "fail_order", { p_order_id: o.id, p_failure_type: "card_needed" });
      logEvent("order.not_placed", { ...ids, order_id: o.id, failure_type: "card_needed" });
    }
    if (ended !== null) return outcomeOf(ended);
  }
  if (!(await hasPaidFeatures(deps.db, r.user_id))) return gate("not_allowed");
  let key: string | ConnectKey;
  if (card) {
    // A card buyer needs only a phone; the card itself is checked by begin_placing.
    if (!account?.buyer_phone) return gate("setup");
    if (!deps.connectKey) {
      // Our own setup is missing, not the buyer's: held as paused and the owner alerted.
      logEvent("zinc.connect_unauthorized", { ...ids, reason: "no_key", alert: true });
      return gate("paused");
    }
    key = deps.connectKey;
  } else {
    const walletKey = await readKey(deps, r.user_id);
    if (!account?.zinc_connected_at || !account.buyer_phone || !walletKey) return gate("setup");
    if (walletKey.env !== deps.env) {
      // Never a live order with a test key, or the other way round.
      logEvent("zinc.env_mismatch", ids);
      return gate("setup");
    }
    key = walletKey.apiKey;
  }

  // 2. Still on time, and still something to buy.
  const ideas = roundIdeas;
  const schedule = await scheduleSettings(deps);
  let failed: string | null = null;
  for (const o of held) {
    const idea = ideas.get(o.idea_id);
    let failure: string | null = null;
    if (!idea?.product_url) failure = "failed";
    else if (
      !ideaArrivesInTime(
        {
          occasionDate: r.occasion_date,
          orderDate: today,
          handlingDaysMax: idea.handling_days_max,
          deliveryDaysMax: idea.delivery_days_max,
        },
        schedule,
      )
    ) {
      failure = "too_late";
    }
    if (failure) {
      failed = await roundRpc(deps, "fail_order", { p_order_id: o.id, p_failure_type: failure });
      logEvent("order.not_placed", { ...ids, order_id: o.id, failure_type: failure });
    }
  }
  // A failure needs the buyer first (reconcile's order), and begin_placing would refuse.
  if (failed !== null) return outcomeOf(failed);

  // 3. Where it ships: the recipient's address read now; anything else, the saved snapshot (D38).
  const addresses = new Map<string, AddressSnapshot>();
  const fresh = new Set<string>();
  const fixed = new Set<string>();
  const saved = await savedSnapshots(deps, held.map((o) => o.id));
  const recipient = held.some((o) => o.ship_to === "recipient") ? await recipientAddress(deps, r.person_id) : null;
  // A gift approved for a list owner's shared address only ships to that same owner's.
  // If it can't be used now (sharing stopped, or the person now links someone else's
  // list), the order ends with nothing bought (T61, T88, T18).
  const sharedOk = recipient?.source === "shared" && isShippableAddress(recipient.draft);
  let ended: string | null = null;
  for (const o of held) {
    if (o.ship_to !== "recipient" || o.address_source !== "shared") continue;
    if (sharedOk && o.address_owner_id !== null && recipient.ownerId === o.address_owner_id) continue;
    ended = await roundRpc(deps, "fail_order", { p_order_id: o.id, p_failure_type: "address_withdrawn" });
    logEvent("order.address_withdrawn", { ...ids, order_id: o.id });
  }
  if (ended !== null) return outcomeOf(ended);
  for (const o of held) {
    if (o.ship_to === "recipient" && recipient && isShippableAddress(recipient.draft)) {
      addresses.set(o.id, recipient.snapshot);
      fresh.add(o.id);
    } else if (o.ship_to !== "recipient" && saved.has(o.id)) {
      addresses.set(o.id, saved.get(o.id)!);
    } else if (o.ship_to !== "recipient" && opts.fixedAddress?.orderIds.includes(o.id)) {
      addresses.set(o.id, opts.fixedAddress.address);
      fixed.add(o.id);
    } else {
      logEvent("order.address_missing", { ...ids, order_id: o.id });
      return outcomeOf(await roundRpc(deps, "hold_orders", { p_round_id: roundId, p_reason: "address" }));
    }
  }

  // 4. Caps, re-checked: never above the saved one.
  const caps = recheckedCaps(r, held, all, roundIdeas, account.over_budget_pct, deps.settings.marginPct);

  // 5. Known short: only when auto top-up is known to be off; otherwise Zinc may charge the card.
  // A card order never touches a wallet.
  if (typeof key === "string" && account.auto_topup_on === false) {
    let balance: number;
    try {
      balance = (await getWallet(deps.http, key)).balanceCents;
    } catch (e) {
      // Can't tell; nothing is sent. The hold stays and the next tick tries again.
      logEvent("zinc.wallet_unavailable", { ...ids, kind: e instanceof ZincError ? e.kind : "unknown" });
      return "held";
    }
    const { error } = await concierge(deps).rpc("set_seen_balance", { p_round_id: roundId, p_cents: balance });
    if (error) fail("Saving the balance failed", error);
    const short = shortfallCents(held.map((o, i) => ({ maxPriceCents: caps[i], feeCents: o.fee_cents })), balance);
    if (short > 0) {
      logEvent("order.short", { ...ids, shortfall_cents: short });
      return outcomeOf(await roundRpc(deps, "hold_orders", { p_round_id: roundId, p_reason: "funds" }));
    }
  }

  // Read before begin_placing, so nothing can fail between it and the POSTs but the POSTs.
  const [budgetMs, attempts, baseMs] = await Promise.all([
    setting(deps, "zinc_place_budget_ms"),
    setting(deps, "zinc_retry_attempts"),
    setting(deps, "zinc_retry_base_ms"),
  ]);

  // 6. Begin: the final checks under the lock, held → placing, committed before any POST.
  const begin = await concierge(deps).rpc("begin_placing", {
    p_round_id: roundId,
    p_lock: lockIso,
    p_today: today,
    p_orders: held.map((o, i) => ({
      id: o.id,
      max_price_cents: caps[i],
      ...(fresh.has(o.id)
        ? { address: addresses.get(o.id), address_source: recipient?.source, address_owner_id: recipient?.ownerId ?? null }
        : fixed.has(o.id)
          ? // Saved as the order's snapshot by begin_placing, under the round lock (D38).
            { address: addresses.get(o.id), address_source: "own", address_owner_id: null }
          : {}),
    })),
  });
  if (begin.error) fail("Beginning to place failed", begin.error);
  const placing = (
    (begin.data ?? []) as {
      id: string;
      idea_id: string;
      idempotency_key: string;
      max_price_cents: number;
      gift_message: string | null;
      funding_mode: string;
      payment_method_id: string | null;
      margin_cents: number | null;
    }[]
  ).sort((a, b) => rank(a.idea_id) - rank(b.idea_id));
  if (placing.length === 0) {
    logEvent("order.begin_refused", ids);
    return outcomeOf((await readRound(deps, roundId))?.status ?? null);
  }

  // 7. POST each one, within the time budget.
  const retry = { attempts, baseMs, sleep: deps.sleep ?? realSleep, random: Math.random };
  const clock = deps.clock ?? Date.now;
  // One budget for the whole run: placeHeldForUser passes its own deadline across rounds.
  const deadline = opts.deadlineMs ?? clock() + budgetMs;
  const results: Result[] = [];
  let rest: "unsent" | "insufficient" | null = null;
  let unauthorized = false;
  // A code about our own Zinc account or our own bug (ACCOUNT_CODES) on a card order: no new card
  // fixes it, so the rest are unsent and the round is held paused for the owner, like a 401.
  let accountCode: string | null = null;
  const mode = card ? "connect" : "zinc_wallet";
  // A card order is charged to the card it was approved with, never the account's current one,
  // and with its own saved margin. Anything missing is refused by sendConnectOrder before it's sent.
  const paymentOf = (o: (typeof placing)[number]): ZincPayment | null =>
    card
      ? { mode: "connect", paymentMethod: o.payment_method_id ?? "", customer: account.stripe_customer_id ?? "", marginCents: o.margin_cents ?? -1 }
      : null;

  const phoneRefused: string[] = [];
  for (const o of placing) {
    if (rest === null && clock() >= deadline) {
      logEvent("order.place_budget_spent", ids);
      rest = "unsent";
    }
    if (rest !== null) {
      results.push({ order_id: o.id, outcome: rest });
      continue;
    }
    const input = {
      reference: o.id,
      idempotencyKey: o.idempotency_key,
      productUrl: ideas.get(o.idea_id)!.product_url!,
      maxPriceCents: o.max_price_cents,
      shipTo: toZincAddress(addresses.get(o.id)!),
      phone: account.buyer_phone,
      giftMessage: o.gift_message,
      payment: paymentOf(o),
    };
    // A declined card stops the run: the rest stay unsent, and record_outcomes ends any whose
    // card was cleared as card_needed.
    const rejected = (code: string | undefined) => {
      const failure = failureTypeFor(code, mode);
      results.push({ order_id: o.id, outcome: "rejected", failure_type: failure });
      if (failure === "card_declined") rest = "unsent";
      if (card && isAccountCode(code)) {
        accountCode = code;
        rest = "unsent";
      }
    };
    try {
      const res = await placeWithRetry(deps.http, key, input, retry);
      if ("insufficient" in res) {
        results.push({ order_id: o.id, outcome: "insufficient", available_cents: res.insufficient.availableCents });
        rest = "insufficient";
      } else if (res.existing?.status === "failed") {
        rejected(res.existing.errorType);
      } else {
        results.push({ order_id: o.id, outcome: "sent", provider_order_id: res.providerOrderId });
      }
    } catch (e) {
      if (e instanceof ZincError && e.kind === "rejected" && card && isAccountCode(e.code)) {
        // Refused before Zinc made anything, for a reason that's ours: held paused and sent again
        // once fixed, on a fresh key so Zinc can't answer the retry with the refusal it stored.
        results.push({ order_id: o.id, outcome: "paused" });
        rest = "unsent";
        accountCode = e.code;
      } else if (e instanceof ZincError && e.kind === "rejected") {
        // A synchronous 4xx on the first try: nothing was created at Zinc. After any ambiguous
        // try placeWithRetry only throws `unavailable`, so this never follows a timeout.
        rejected(e.code);
        // The rest are still sent, unlike after a declined card: left unsent they'd be held to
        // retry on the next tick with the same phone, so each gift fails now and is told once.
        if (e.phoneRefused) phoneRefused.push(o.id);
      } else if (e instanceof ZincError && e.kind === "unauthorized") {
        // The key was revoked: nothing was created. A buyer's own key needs them to set up again;
        // the app's key is ours to fix.
        results.push({ order_id: o.id, outcome: "unsent" });
        rest = "unsent";
        unauthorized = true;
      } else {
        // It may exist at Zinc: it stays placing for the sweep, and nothing more is sent now.
        results.push({ order_id: o.id, outcome: "unknown" });
        rest = "unsent";
        logEvent("order.outcome_unknown", { ...ids, order_id: o.id, kind: e instanceof ZincError ? e.kind : "unknown" });
      }
    }
  }

  // 8. Record what happened; only orders still placing are touched, so a faster webhook wins.
  let status = await roundRpc(deps, "record_outcomes", { p_round_id: roundId, p_results: results });
  if (phoneRefused.length > 0) await markPhoneRefused(deps, roundId, phoneRefused, ids);
  for (const res of results) {
    logEvent("order.place_result", {
      ...ids,
      order_id: res.order_id,
      outcome: res.outcome,
      ...(res.available_cents !== undefined ? { available_cents: res.available_cents } : {}),
    });
  }
  if (accountCode !== null) {
    // Our Zinc account or our own code is at fault, not the buyer's card: paused, the owner alerted.
    logEvent("zinc.connect_unauthorized", { ...ids, reason: "account", code: accountCode, alert: true });
    status = await roundRpc(deps, "gate_held_orders", { p_round_id: roundId, p_reason: "paused" });
  } else if (unauthorized && card) {
    // Nobody is asked to fix their setup: paused, and the owner alerted (design/operations.md).
    logEvent("zinc.connect_unauthorized", { ...ids, reason: "refused", alert: true });
    status = await roundRpc(deps, "gate_held_orders", { p_round_id: roundId, p_reason: "paused" });
  } else if (unauthorized) {
    logEvent("zinc.unauthorized", ids);
    status = await roundRpc(deps, "gate_held_orders", { p_round_id: roundId, p_reason: "setup" });
  }
  return outcomeOf(status);
}

/**
 * Notes on orders Zinc refused for the buyer's phone that it was the phone (failure_code), so the
 * buyer is told to check it in Settings. It's the one write here outside the money-path SQL:
 * record_outcomes has already ended the orders, this only labels them, and it runs under the
 * round's lease before anything tells the buyer. A failed write is logged, never thrown: the
 * orders stay plain store failures, told in general words.
 */
async function markPhoneRefused(deps: PurchaseDeps, roundId: string, orderIds: string[], ids: { round_id: string; user_id: string }) {
  const { error } = await concierge(deps)
    .from("orders")
    .update({ failure_code: PHONE_REFUSED })
    .eq("round_id", roundId)
    .in("id", orderIds)
    .eq("status", "failed")
    .is("failure_code", null);
  if (error) logEvent("order.phone_code_unsaved", { ...ids, ...errorFields(error), alert: true });
  // Our phone check let this number through: the owner looks, once per run however many gifts
  // it failed (design/operations.md > Card failure codes).
  logEvent("order.phone_rejected", { ...ids, order_id: orderIds[0], order_count: orderIds.length, alert: true });
}

/**
 * Tries the user's held rounds again (AC-21): claim, place, release, earliest deadline
 * first. Matches PlaceHeld once `deps` is bound. No held rounds means no Zinc call.
 * Address holds are left out (PLACEABLE_HOLDS): only saving that person's address places
 * them (placeAddressHeld).
 */
export async function placeHeldForUser(userId: string, deps: PurchaseDeps): Promise<void> {
  const rounds = (await heldRounds(deps, userId)).filter((r) => PLACEABLE_HOLDS.includes(r.attention_reason as AttentionReason));
  await placeEach(rounds, userId, deps, {});
}

/**
 * After a person's address is saved: places that person's rounds held for an address (a
 * missing one, or one Zinc rejected, whose replacement order waits on it, AC-26). Nothing
 * else the user has held is touched.
 */
export async function placeAddressHeld(userId: string, personId: string, deps: PurchaseDeps): Promise<void> {
  const rounds = (await heldRounds(deps, userId)).filter((r) => r.person_id === personId && r.attention_reason === "address");
  await placeEach(rounds, userId, deps, { address: true });
}

async function heldRounds(deps: PurchaseDeps, userId: string) {
  const { data, error } = await concierge(deps).rpc("held_rounds_for_user", { p_user_id: userId });
  if (error) fail("Loading held rounds failed", error);
  return data ?? [];
}

/**
 * One zinc_place_budget_ms covers every round: once it's spent no new round is claimed
 * (the tick tries them). One round failing never stops the rest.
 */
async function placeEach(rounds: { id: string }[], userId: string, deps: PurchaseDeps, opts: { address?: boolean }): Promise<void> {
  if (rounds.length === 0) return;
  const clock = deps.clock ?? Date.now;
  const deadlineMs = clock() + (await setting(deps, "zinc_place_budget_ms"));
  for (const round of rounds) {
    const ids = { round_id: round.id, user_id: userId };
    if (clock() >= deadlineMs) {
      logEvent("order.place_budget_spent", ids);
      return;
    }
    try {
      const lock = await claimRoundNow(deps, round.id);
      if (!lock) continue;
      const outcome = await withLease(deps, round.id, lock, () => placeRound(round.id, lock, deps, { deadlineMs, ...opts }));
      logEvent("order.place_held", { ...ids, outcome });
      // A new hold or failure is told at once, as after approval; nothing due means "busy".
      if (outcome === "held") await deps.advanceRound(round.id);
    } catch (e) {
      logEvent("order.place_failed", { ...ids, ...errorFields(e) });
    }
  }
}

/**
 * Orders left placing longer than placing_stale_minutes (a crash, a timeout): looked up at
 * Zinc by our reference and settled; one Zinc can't find is marked unconfirmed for the
 * owner. It never resends (owner, 2026-11-06). Returns how many it settled or marked.
 */
export async function sweepStalePlacing(deps: PurchaseDeps): Promise<number> {
  const db = concierge(deps);
  const { data, error } = await db.rpc("stale_placing_orders", { p_now: deps.now.toISOString() });
  if (error) fail("Loading stale orders failed", error);
  let done = 0;
  for (const o of data ?? []) {
    const ids = { order_id: o.id, round_id: o.round_id, user_id: o.user_id };
    try {
      // A card order is looked up with the app's key, a wallet order with its buyer's.
      const key = await zincKeyFor(deps, o);
      if (!key || key.env !== deps.env) {
        // Looking it up with no key, or the other environment's, would wrongly find nothing.
        // An order stuck placing that we can't look up needs the owner (health email, W5-3).
        logEvent("order.sweep_skipped", { ...ids, reason: key ? "env_mismatch" : "no_key", alert: true });
        continue;
      }
      const found = await findOrderByReference(deps.http, key.key, o.id);
      if (!found) {
        await roundRpc(deps, "mark_unconfirmed", { p_order_id: o.id });
        // The owner settles it by hand (design/operations.md > Unconfirmed orders), so it alerts (E8).
        logEvent("order.unconfirmed", { ...ids, alert: true });
        done++;
        // The buyer hears "still confirming" now, not at the next tick (owner: always told).
        // advanceRound is bound with justPlaced: it only tells, with a fresh claim (S1).
        try {
          await deps.advanceRound(o.round_id);
        } catch (e) {
          logEvent("order.sweep_tell_failed", { ...ids, ...errorFields(e) });
        }
        continue;
      }
      if (found.status === "pending") continue; // still processing at Zinc: its webhook or a later sweep settles it
      const price = placedPrice(found);
      const settled = await db.rpc("settle_order", {
        p_user_id: o.user_id,
        p_order_id: o.id,
        p_status: found.status,
        p_failure_type: found.status === "failed" ? failureTypeFor(found.errorType, o.funding_mode) : "failed",
        p_price: price,
      });
      if (settled.error) fail("Settling the order failed", settled.error);
      if (found.status === "placed" && o.funding_mode === "connect") alertIfOver(o, price);
      if (found.status === "failed" && o.funding_mode === "connect" && isAccountCode(found.errorType)) {
        // Our Zinc account, not the buyer's card: the owner fixes it (design/operations.md > Alerts).
        logEvent("zinc.connect_unauthorized", { ...ids, reason: "account", code: found.errorType, alert: true });
      }
      logEvent("order.swept", { ...ids, status: found.status, ...(found.status === "failed" ? { code: found.failureCode ?? null } : {}) });
      done++;
      // Tell the buyer now, the way the webhook does: the gift is ordered, or a failure needs them
      // (a failure after the round closed through orderPlaced, S2). A failed email never undoes
      // the settlement; the tick retries the "ordered" and late-failure emails.
      try {
        if (found.status === "placed") await deps.orderPlaced?.(o.round_id);
        else {
          if (settled.data === "needs_attention") await deps.advanceRound(o.round_id);
          await deps.orderPlaced?.(o.round_id);
        }
      } catch (e) {
        logEvent("order.sweep_tell_failed", { ...ids, ...errorFields(e) });
      }
    } catch (e) {
      // One order can't stop the rest; the next sweep tries again.
      // An order stuck placing that we couldn't look up: the buyer hasn't been told yet (W5-3).
      logEvent("order.sweep_failed", { ...ids, ...errorFields(e), alert: true });
    }
  }
  return done;
}

