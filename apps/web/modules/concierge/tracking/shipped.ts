import { carrierName, compareDates, expectedArrival, trackingLink, type StepKey } from "@gifts-af/core";
import { shortDate } from "@/lib/occasion-format";
import { errorFields, logEvent } from "@/lib/log";
import { notify, type NotifyResult } from "../notify/notify";
import { occasionWord } from "../rounds/emails";
import type { TrackingCandidate } from "../rounds/store";
import type { TrackingNewsDeps } from "./news";

// The shipped email: when a bought gift is first seen shipped, the buyer is told once, with the
// carrier, the tracking link and when it's expected (T121). Sent from the daily run, like the late
// and back-on-time news (owner, 2026-11-23), and claimed once in round_sends as
// `shipped:<order id>` before it's sent, so a replayed tracking event or two runs at once can't
// send it twice. Only an order still `shipped` is told: a store cancel moves it to failed, and a
// delivered one is told by the delivered email instead. Each gift gets its own email.

type ShippedDeps = TrackingNewsDeps;

const shippedKey = (c: TrackingCandidate): StepKey => `shipped:${c.orderId}`;

export async function runShippedEmails(deps: ShippedDeps): Promise<{ sent: number }> {
  const due = (await deps.store.trackingCandidates(deps.today)).filter((c) => c.status === "shipped" && !c.sentSteps.has(shippedKey(c)));
  if (due.length === 0) return { sent: 0 };
  // Read only when there's a gift to tell; unreadable means off, so a missing row sends nothing.
  try {
    if ((await deps.setting("shipped_email_enabled")) !== 1) return { sent: 0 };
  } catch (err) {
    logEvent("tracking.shipped_setting_unreadable", { ...errorFields(err) });
    return { sent: 0 };
  }
  let sent = 0;
  for (const c of due) {
    if (await tellShipped(c, deps)) sent++;
  }
  return { sent };
}

/**
 * Claims the gift's key and sends its email. A refused or failed send gives the key back, so the
 * next run tries again (like the tracking news). True when an email went out.
 */
async function tellShipped(c: TrackingCandidate, deps: ShippedDeps): Promise<boolean> {
  const ids = { user_id: c.userId, round_id: c.roundId, order_id: c.orderId };
  const step = shippedKey(c);
  let result: NotifyResult;
  try {
    if (!(await deps.store.recordSend(c.roundId, c.userId, step))) return false;
  } catch (err) {
    logEvent("tracking.shipped_failed", { ...ids, ...errorFields(err), alert: true });
    return false;
  }
  try {
    result = await notify(
      { userId: c.userId, roundId: c.roundId, kind: "gift_shipped", data: shippedData(c, deps.today), links: { open: { path: `/rounds/${c.roundId}` } } },
      deps.notify,
    );
  } catch (err) {
    logEvent("tracking.shipped_failed", { ...ids, ...errorFields(err), alert: true });
    result = { ok: false, error: "threw" };
  }
  if (result.ok) {
    logEvent("tracking.shipped_sent", ids);
    return true;
  }
  try {
    await deps.store.forgetSend(c.roundId, step);
  } catch (err) {
    logEvent("tracking.shipped_release_failed", { ...ids, ...errorFields(err), alert: true });
  }
  if (result.error !== "threw") logEvent("tracking.shipped_failed", { ...ids, alert: true });
  return false;
}

/** What the email says: the package with a tracking link first, as on the round screen; a day already past is left out. */
function shippedData(c: TrackingCandidate, today: string) {
  const packages = c.packages ?? [];
  const pkg = packages.find((p) => trackingLink(p) !== null) ?? packages[0];
  const trackUrl = pkg ? trackingLink(pkg) : null;
  const carrier = pkg ? carrierName(pkg.carrier) : null;
  const expected = expectedArrival(c);
  const showDate = expected !== null && compareDates(expected.date, today) >= 0;
  return {
    personName: c.personName,
    occasion: occasionWord(c.occasionKind),
    dateText: shortDate(c.occasionDate),
    giftTitle: c.title,
    ...(carrier ? { carrierText: carrier } : {}),
    ...(trackUrl ? { trackUrl } : {}),
    ...(showDate ? { expectedText: shortDate(expected.date), ...(expected.source === "store_range" ? { usual: true } : {}) } : {}),
  };
}
