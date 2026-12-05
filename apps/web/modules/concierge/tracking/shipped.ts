import { arrivalState, carrierName, compareDates, expectedArrival, trackingLink, type StepKey, type TrackedPackage } from "@gifts-af/core";
import { shortDate } from "@/lib/occasion-format";
import { errorFields, logEvent } from "@/lib/log";
import { NO_EMAIL, notify } from "../notify/notify";
import type { ShippedPackage } from "../notify/templates";
import { occasionWord } from "../rounds/emails";
import type { TrackingCandidate } from "../rounds/store";
import { newest, type TrackingNewsDeps } from "./news";

// The shipped email (T121): when a bought gift is first seen shipped, the buyer is told once, with
// each package's carrier and tracking link and when it's expected. The webhook that moves the order
// to shipped tells it at once (tellShippedOrder), like the delivered email; the daily run tells any
// shipped gift still untold (runShippedEmails). Either claims `shipped:<order id>` in round_sends
// before sending, so a replayed event, a webhook beside the tick, or two runs can't send it twice.
// Only an order still `shipped` is told: a store cancel moves it to failed, and a delivered one is
// told by the delivered email instead. Each gift gets its own email.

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

/** The tick's step: every shipped gift whose occasion is today or later and whose email isn't recorded. */
export async function runShippedEmails(deps: ShippedDeps): Promise<{ sent: number }> {
  const due = (await deps.store.trackingCandidates(deps.today)).filter((c) => c.status === "shipped" && !c.sentSteps.has(shippedKey(c)));
  if (due.length === 0 || !(await enabled(deps))) return { sent: 0 };
  let sent = 0;
  for (const c of due) {
    if (await tellShipped(c, deps)) sent++;
  }
  return { sent };
}

/**
 * The webhook's teller, once an event leaves the order shipped: tells it now, whatever its
 * occasion date, so a gift that ships after the day still gets its tracking link. True when sent.
 */
export async function tellShippedOrder(orderId: string, deps: ShippedDeps): Promise<boolean> {
  const c = await deps.store.shippedCandidate(orderId);
  if (!c || c.sentSteps.has(shippedKey(c)) || !(await enabled(deps))) return false;
  return tellShipped(c, deps);
}

const isDelivered = (p: TrackedPackage) => p.status?.trim().toLowerCase() === "delivered";

/**
 * Claims the gift's key and sends its email. A refused send gives the key back, so the next run
 * tries again. A send that throws keeps it: the email may have gone, and a lost email beats a
 * duplicate. With every package already delivered, or no email address, the key is kept and
 * nothing is sent. True when an email went out.
 */
async function tellShipped(c: TrackingCandidate, deps: ShippedDeps): Promise<boolean> {
  const ids = { user_id: c.userId, round_id: c.roundId, order_id: c.orderId };
  const step = shippedKey(c);
  try {
    if (!(await deps.store.recordSend(c.roundId, c.userId, step))) return false;
  } catch (err) {
    logEvent("tracking.shipped_failed", { ...ids, ...errorFields(err), alert: true });
    return false;
  }
  const packages = c.packages ?? [];
  if (packages.length > 0 && packages.every(isDelivered)) {
    logEvent("tracking.shipped_skipped", { ...ids, reason: "delivered" });
    return false;
  }
  let result;
  try {
    result = await notify(
      { userId: c.userId, roundId: c.roundId, kind: "gift_shipped", data: shippedData(c, deps.today), links: { open: { path: `/rounds/${c.roundId}` } } },
      deps.notify,
    );
  } catch (err) {
    logEvent("tracking.shipped_failed", { ...ids, ...errorFields(err), kept: true, alert: true });
    return false;
  }
  if (result.ok) {
    logEvent("tracking.shipped_sent", ids);
    return true;
  }
  if (result.error === NO_EMAIL) {
    logEvent("tracking.shipped_skipped", { ...ids, reason: "no_email" });
    return false;
  }
  try {
    await deps.store.forgetSend(c.roundId, step);
  } catch (err) {
    logEvent("tracking.shipped_release_failed", { ...ids, ...errorFields(err), alert: true });
  }
  logEvent("tracking.shipped_failed", { ...ids, alert: true });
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

/**
 * What the email says. A day already past is left out. Late (after the occasion, the occasion
 * already passed, or the buyer was last told it's late) says so plainly, rather than promising to
 * warn about lateness the late email has told or will tell.
 */
function shippedData(c: TrackingCandidate, today: string) {
  const expected = expectedArrival(c);
  const state = expected ? arrivalState(expected.date, c.occasionDate, today) : null;
  const late = state === "late" || compareDates(today, c.occasionDate) > 0 || newest(c, "late") > newest(c, "ontime");
  return {
    personName: c.personName,
    occasion: occasionWord(c.occasionKind),
    dateText: shortDate(c.occasionDate),
    giftTitle: c.title,
    packages: shippedPackages(c.packages ?? []),
    ...(expected && state !== "past" ? { expectedText: shortDate(expected.date), ...(expected.source === "store_range" ? { usual: true } : {}) } : {}),
    ...(late ? { late: true } : {}),
  };
}
