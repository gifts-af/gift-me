import { arrivalState, carrierName, compareDates, expectedArrival, trackingLink, type StepKey, type TrackedPackage } from "@gifts-af/core";
import { shortDate } from "@/lib/occasion-format";
import { errorFields, logEvent } from "@/lib/log";
import { NO_EMAIL, notify } from "../notify/notify";
import type { ShippedGift, ShippedPackage } from "../notify/templates";
import { occasionWord } from "../rounds/emails";
import type { TrackingCandidate } from "../rounds/store";
import { newest, type TrackingNewsDeps } from "./news";

// The shipped email (T121): when a bought gift is first seen shipped, the buyer is told once, with
// each package's carrier and tracking link and when it's expected. The webhook that moves an order
// to shipped tells it at once (tellShippedOrder), like the delivered email; the daily run tells any
// shipped gift still untold (runShippedEmails). Only an order still `shipped` is told: a store
// cancel moves it to failed, and a delivered one is told by the delivered email instead.
//
// One email per round (ALL-219, T122): every gift of the round shipped and untold goes in one
// email, its `shipped:<order id>` keys claimed together in one statement. A replayed event, a
// webhook beside the tick, or two webhooks for two gifts at once split the keys between them, so
// each gift is in exactly one email; a gift that ships days later gets its own email then.

type ShippedDeps = TrackingNewsDeps;

const shippedKey = (c: TrackingCandidate): StepKey => `shipped:${c.orderId}`;

/** The switch, read only when there's a gift to tell; unreadable means off, so a missing row sends nothing. */
async function enabled(deps: ShippedDeps): Promise<boolean> {
  try {
    return (await deps.setting("shipped_email_enabled")) === 1;
  } catch (err) {
    logEvent("tracking.shipped_setting_unreadable", { ...errorFields(err) });
    return false;
  }
}

/** Untold gifts grouped by round, in the order given. */
function byRound(candidates: TrackingCandidate[]): TrackingCandidate[][] {
  const rounds = new Map<string, TrackingCandidate[]>();
  for (const c of candidates) {
    if (c.status !== "shipped" || c.sentSteps.has(shippedKey(c))) continue;
    rounds.set(c.roundId, [...(rounds.get(c.roundId) ?? []), c]);
  }
  return [...rounds.values()];
}

/** The tick's step: every shipped gift whose occasion is today or later and whose email isn't recorded. `sent` counts emails. */
export async function runShippedEmails(deps: ShippedDeps): Promise<{ sent: number }> {
  const rounds = byRound(await deps.store.trackingCandidates(deps.today));
  if (rounds.length === 0 || !(await enabled(deps))) return { sent: 0 };
  let sent = 0;
  for (const gifts of rounds) {
    if (await tellShipped(gifts, deps)) sent++;
  }
  return { sent };
}

/**
 * The webhook's teller, once an event leaves the order shipped: tells it now, with every other
 * gift of its round shipped and untold, whatever the occasion date, so a gift that ships after the
 * day still gets its tracking link. True when an email went out.
 */
export async function tellShippedOrder(orderId: string, deps: ShippedDeps): Promise<boolean> {
  const [gifts] = byRound(await deps.store.shippedInRound(orderId));
  if (!gifts || !(await enabled(deps))) return false;
  return tellShipped(gifts, deps);
}

const isDelivered = (p: TrackedPackage) => p.status?.trim().toLowerCase() === "delivered";

/**
 * Claims the round's gifts' keys together and sends one email naming those it got. A refused send
 * gives every key back, so the next run tries again. A send that throws keeps them: the email may
 * have gone, and a lost email beats a duplicate. A gift with every package already delivered, or a
 * buyer with no email address, keeps its key and nothing is sent for it. True when an email went out.
 */
async function tellShipped(gifts: TrackingCandidate[], deps: ShippedDeps): Promise<boolean> {
  const [first] = gifts;
  const round = { user_id: first.userId, round_id: first.roundId };
  let claimed: StepKey[];
  try {
    claimed = await deps.store.claimSends(first.roundId, first.userId, gifts.map(shippedKey));
  } catch (err) {
    logEvent("tracking.shipped_failed", { ...round, ...errorFields(err), alert: true });
    return false;
  }
  const ours = gifts.filter((c) => claimed.includes(shippedKey(c)));
  const told: TrackingCandidate[] = [];
  for (const c of ours) {
    const packages = c.packages ?? [];
    if (packages.length > 0 && packages.every(isDelivered)) logEvent("tracking.shipped_skipped", { ...round, order_id: c.orderId, reason: "delivered" });
    else told.push(c);
  }
  if (told.length === 0) return false;
  const each = (event: string, extra: Record<string, unknown> = {}) => {
    for (const c of told) logEvent(event, { ...round, order_id: c.orderId, ...extra });
  };
  let result;
  try {
    result = await notify(
      {
        userId: first.userId,
        roundId: first.roundId,
        kind: "gift_shipped",
        data: { ...occasion(first), gifts: told.map((c) => shippedGift(c, deps.today)) },
        links: { open: { path: `/rounds/${first.roundId}` } },
      },
      deps.notify,
    );
  } catch (err) {
    each("tracking.shipped_failed", { ...errorFields(err), kept: true, alert: true });
    return false;
  }
  if (result.ok) {
    each("tracking.shipped_sent", { gifts: told.length });
    return true;
  }
  if (result.error === NO_EMAIL) {
    each("tracking.shipped_skipped", { reason: "no_email" });
    return false;
  }
  try {
    await deps.store.forgetSends(first.roundId, told.map(shippedKey));
  } catch (err) {
    logEvent("tracking.shipped_release_failed", { ...round, ...errorFields(err), alert: true });
  }
  each("tracking.shipped_failed", { alert: true });
  return false;
}

/** Each package once, by carrier and number, in the order Zinc gave them. */
function shippedPackages(packages: TrackedPackage[]): ShippedPackage[] {
  const seen = new Set<string>();
  const out: ShippedPackage[] = [];
  for (const p of packages) {
    const id = `${p.carrier.trim().toLowerCase()}|${p.trackingNumber}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const carrier = carrierName(p.carrier);
    const url = trackingLink(p);
    out.push({ ...(carrier ? { carrierText: carrier } : {}), ...(url ? { trackUrl: url } : {}) });
  }
  return out;
}

/** Whose occasion, shared by every gift of the round. */
function occasion(c: TrackingCandidate) {
  return { personName: c.personName, occasion: occasionWord(c.occasionKind), dateText: shortDate(c.occasionDate) };
}

/**
 * What the email says of one gift. A day already past is left out. Late (after the occasion, the
 * occasion already passed, or the buyer was last told it's late) says so plainly, per gift, rather
 * than promising to warn about lateness the late email has told or will tell.
 */
function shippedGift(c: TrackingCandidate, today: string): ShippedGift {
  const expected = expectedArrival(c);
  const state = expected ? arrivalState(expected.date, c.occasionDate, today) : null;
  const late = state === "late" || compareDates(today, c.occasionDate) > 0 || newest(c, "late") > newest(c, "ontime");
  return {
    giftTitle: c.title,
    packages: shippedPackages(c.packages ?? []),
    ...(expected && state !== "past" ? { expectedText: shortDate(expected.date), ...(expected.source === "store_range" ? { usual: true } : {}) } : {}),
    ...(late ? { late: true } : {}),
  };
}
