// Fixing an address the store rejected for a gift going to the buyer or another address. The
// rejection (fail_order_row) left a held copy of the order with no address; the buyer corrects the
// address they gave and it's placed at once, as saving a person's address places theirs
// (placeAddressHeld). The held order keeps its cap and fees, so it's never bought above what the
// buyer approved, and the idea isn't re-priced for the new state (owner, 2026-12-05). Settings and
// the person are never changed here (owner, 2026-12-05: Settings may be shared, T61).
//
// Everything arrives through `deps` (E3). Events carry ids and reason codes only (E6).
import { checkAddress, type AddressDraft, type AddressField } from "@gifts-af/core";
import { logEvent } from "@/lib/log";
import { readHoldGate } from "../rounds/hold-gate";
import type { DbDeps } from "../zinc/types";
import { notPaidError, tellCustomer, typedSnapshot, type ApproveResult } from "./approve";
import { placeRound } from "./place";
import { sameAddress } from "./replace";
import {
  buyerAddress,
  claimRoundNow,
  concierge,
  fail,
  liveOrders,
  readRound,
  savedSnapshots,
  withLease,
  type AddressSnapshot,
  type PurchaseDeps,
  type RoundRow,
} from "./store";

const REJECTED = "invalid_shipping_address";

type OrderRead = {
  id: string;
  idea_id: string;
  status: string;
  ship_to: string;
  failure_type: string | null;
  max_price_cents: number;
  fee_cents: number;
  max_charge_cents: number | null;
  funding_mode: string;
};

type Fixable =
  | { kind: "none" }
  /** Held gifts going to different places, or rejected at different addresses: one form can't fix them (rare). */
  | { kind: "mixed" }
  | { kind: "one"; held: OrderRead[]; shipTo: "buyer" | "other"; rejected: AddressSnapshot; rejectedAll: AddressSnapshot[] };

/**
 * The round's held orders going to the buyer or another address whose idea had an address the
 * store rejected (the round page's fix_address hold), with the address it rejected last for each.
 * One fix covers them only when they all ship to the same kind of place and were last rejected
 * at the same address, so a corrected address never goes to a gift that was going elsewhere.
 */
async function fixable(deps: DbDeps, roundId: string): Promise<Fixable> {
  const { data, error } = await concierge(deps)
    .from("orders")
    .select("id, idea_id, status, ship_to, failure_type, max_price_cents, fee_cents, max_charge_cents, funding_mode")
    .eq("round_id", roundId)
    .order("created_at", { ascending: false })
    .order("id");
  if (error) fail("Loading the round's orders failed", error);
  const rows = (data ?? []) as OrderRead[];
  // Only rejections of an address the buyer gave: a person's address is fixed on their page.
  const rejected = rows.filter((o) => o.status === "failed" && o.failure_type === REJECTED && o.ship_to !== "recipient");
  const held = rows.filter((o) => o.status === "held" && o.ship_to !== "recipient" && rejected.some((x) => x.idea_id === o.idea_id));
  if (held.length === 0) return { kind: "none" };
  const theirs = rejected.filter((x) => held.some((o) => o.idea_id === x.idea_id));
  const snapshots = await savedSnapshots(deps, theirs.map((o) => o.id));
  // Newest first, so the first rejection found for an idea is its latest.
  const latest = held.map((o) => snapshots.get(theirs.find((x) => x.idea_id === o.idea_id && snapshots.has(x.id))?.id ?? ""));
  const first = latest[0];
  if (!first || latest.some((s) => !s || !sameAddress(s, first)) || held.some((o) => o.ship_to !== held[0].ship_to)) return { kind: "mixed" };
  return { kind: "one", held, shipTo: held[0].ship_to === "buyer" ? "buyer" : "other", rejected: first, rejectedAll: [...snapshots.values()] };
}

/** Open for a fix: needs the buyer for an address, not closed, and today (UTC) before ship-by. */
function open(r: RoundRow, now: Date): boolean {
  return r.status === "needs_attention" && r.attention_reason === "address" && r.closed_at === null && now.toISOString().slice(0, 10) < r.ship_by_deadline;
}

export type AddressFix = {
  orderIds: string[];
  shipTo: "buyer" | "other";
  /** The address the store rejected most recently, to start the form from. Shown only to its buyer. */
  rejected: AddressSnapshot;
  /** The most the held gifts can cost: their card charge caps, or wallet caps plus fees. */
  capCents: number;
  byCard: boolean;
  /** It ships to the buyer, and Settings holds the address the store rejected. */
  settingsSame: boolean;
};

/**
 * What the fix page shows: "mixed" when the gifts can't share one fix; null when there's nothing
 * this buyer can fix on this round now.
 */
export async function readAddressFix(deps: DbDeps, input: { userId: string; roundId: string }): Promise<AddressFix | "mixed" | null> {
  const r = await readRound(deps, input.roundId);
  if (!r || r.user_id !== input.userId || !open(r, deps.now)) return null;
  const fix = await fixable(deps, r.id);
  if (fix.kind === "none") return null;
  if (fix.kind === "mixed") return "mixed";
  const { held, shipTo, rejected } = fix;
  const byCard = held.every((o) => o.funding_mode === "connect" && o.max_charge_cents !== null);
  const capCents = held.reduce((sum, o) => sum + (byCard ? o.max_charge_cents! : o.max_price_cents + o.fee_cents), 0);
  let settingsSame = false;
  if (shipTo === "buyer") {
    const mine = await buyerAddress(deps, input.userId);
    settingsSame = mine !== null && sameAddress(mine.snapshot, rejected);
  }
  return { orderIds: held.map((o) => o.id), shipTo, rejected, capCents, byCard, settingsSame };
}

export type FixAddressError =
  | "not_found"
  | "not_allowed"
  | "no_card"
  | "busy"
  | "not_open"
  | "not_current"
  | "mixed"
  /** Placing can't go ahead now (ordering off, payment not set up): nothing is sent, the page shows why. */
  | "on_hold"
  | "bad_address"
  | "same_address";
export type FixAddressResult =
  /** `rejectedAgain`: the store refused the corrected address too, so it's held for an address again. */
  | (Extract<ApproveResult, { ok: true }> & { rejectedAgain?: true })
  | { ok: false; error: FixAddressError; fields?: Partial<Record<AddressField, string>> };

/**
 * Orders the held gifts with the corrected address: under the round lease, with the round, the
 * orders and placing's gates read again, never to an address the store already rejected for them,
 * then placed as any address hold is and the buyer told as after a buy.
 */
export async function fixHeldAddress(input: { userId: string; roundId: string; address: AddressDraft }, deps: PurchaseDeps): Promise<FixAddressResult> {
  const { userId, roundId } = input;
  const ids = { round_id: roundId, user_id: userId };
  const refuse = (error: FixAddressError, fields?: Partial<Record<AddressField, string>>): FixAddressResult => {
    logEvent("order.address_fix_refused", { ...ids, reason: error });
    return fields ? { ok: false, error, fields } : { ok: false, error };
  };

  const checked = checkAddress(input.address);
  if (!checked.ok) return refuse("bad_address", checked.errors);
  const address = typedSnapshot(checked.value);

  const owned = await readRound(deps, roundId);
  if (!owned || owned.user_id !== userId) return refuse("not_found");

  const lock = await claimRoundNow(deps, roundId);
  if (!lock) {
    // Someone holds the lease (a second tap while the first is placing): busy. Nobody does, so the
    // round can't be leased any more (ordered, or closed): it was sorted out meanwhile.
    const now = await readRound(deps, roundId);
    const leased = now?.locked_until != null && Date.parse(now.locked_until) > deps.now.getTime();
    return refuse(leased ? "busy" : "not_open");
  }

  let several = false;
  let rejectedAgain = false;
  const refused = await withLease(deps, roundId, lock, async (): Promise<FixAddressResult | null> => {
    const r = await readRound(deps, roundId);
    if (!r || r.user_id !== userId) return refuse("not_found");
    if (!open(r, deps.now)) return refuse("not_open");
    const fix = await fixable(deps, roundId);
    if (fix.kind === "none") return refuse("not_current");
    if (fix.kind === "mixed") return refuse("mixed");
    if (fix.rejectedAll.some((s) => sameAddress(s, address))) return refuse("same_address");
    // Placing's own gates, as the round page reads them: anything that would stop it before it
    // sends would drop the typed address, so it's refused here and the page says what it waits on.
    const gate = await readHoldGate(deps.db, userId, { adminDb: deps.db, zincEnv: deps.env });
    if (!gate.paid) return refuse(await notPaidError(deps, userId));
    if (!gate.orderingOn || !gate.setUp) return refuse("on_hold");
    several = (await liveOrders(deps, roundId)).length > 1;
    const outcome = await placeRound(roundId, lock, deps, { address: true, fixedAddress: { orderIds: fix.held.map((o) => o.id), address } });
    logEvent("order.address_fixed", { ...ids, orders: fix.held.length, outcome });
    // The person was removed or the occasion turned off since the page loaded: nothing was sent.
    if (outcome === "not_ready") return refuse("not_open");
    rejectedAgain = await refusedAgain(deps, fix.held.map((o) => o.id));
    return null;
  });
  if (refused) return refused;
  // tellCustomer only ever answers ok: the order is saved by now.
  const told = (await tellCustomer(deps, roundId, ids, several)) as Extract<ApproveResult, { ok: true }>;
  return rejectedAgain ? { ...told, rejectedAgain: true } : told;
}

/** Whether the store rejected the address of any of these orders just now (fail_order_row marks them failed). */
async function refusedAgain(deps: DbDeps, orderIds: string[]): Promise<boolean> {
  const { data, error } = await concierge(deps).from("orders").select("id").in("id", orderIds).eq("status", "failed").eq("failure_type", REJECTED).limit(1);
  if (error) fail("Reading whether the store rejected the address failed", error);
  return (data ?? []).length > 0;
}
