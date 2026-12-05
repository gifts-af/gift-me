// Zinc's tracking, shipped, estimate, delivered and pickup events: where a bought gift is.
// Order status only moves forward, and every write locks the round first in SQL
// (record_tracking, mark_delivered), so a retry or a duplicate running alongside changes
// nothing twice. Packages are whitelisted before and again inside SQL (T42). Logs carry ids
// only: never tracking numbers or links (E6).
import { z } from "zod";
import { calendarDay, latestEstimate, packagesFromZinc, packagesToRows, type TrackedPackage } from "@gifts-af/core";
import { errorFields, logEvent } from "@/lib/log";
import { checkCharge, eventTime, loadOrder, placedPriceFor, type WebhookScope } from "./events";
import { getOrder } from "./orders";
import type { ZincEvent } from "./signature";
import type { ZincDeps } from "./types";

export type TrackingDeps = ZincDeps & {
  /** A whole-number app setting; throws when it's missing (T23). */
  setting: (key: string) => Promise<number>;
  /** The engine's tellOrdered, for an order whose order.placed was lost. */
  orderPlaced?: (roundId: string) => Promise<unknown>;
  /** The delivered email, once the round is delivered. */
  tellDelivered?: (roundId: string) => Promise<unknown>;
  /** The shipped email, once an event leaves the order shipped; it claims its own key, so a repeat sends nothing (T121). */
  tellShipped?: (orderId: string) => Promise<unknown>;
};

export const TRACKING_EVENTS = new Set([
  "order.tracking_received",
  "order.shipped",
  "order.estimated_delivery_updated",
  "order.delivered",
  "order.available_for_pickup",
]);

const zincTracking = z.object({ tracking_numbers: z.unknown() });

/** Whether any of Zinc's package entries gives an estimate that isn't a real calendar day. */
function hasBadEstimate(raw: unknown): boolean {
  if (!Array.isArray(raw)) return false;
  return raw.some((e) => {
    const v: unknown = typeof e === "object" && e !== null ? (e as Record<string, unknown>).estimated_delivery_date : null;
    return v !== null && v !== undefined && v !== "" && calendarDay(v) === null;
  });
}

/** Applies one tracking event to an order within the webhook's scope. Throws only where a Zinc retry could help. */
export async function handleTrackingEvent(scope: WebhookScope, event: ZincEvent, deps: TrackingDeps): Promise<void> {
  if ((await deps.setting("order_tracking_enabled")) !== 1) {
    logEvent("tracking.event_ignored", { zinc_event: event.event, reason: "off" });
    return;
  }
  // Gifts ship to a home address; pickup isn't handled in the MVP.
  if (event.event === "order.available_for_pickup") {
    logEvent("tracking.event_ignored", { zinc_event: event.event, reason: "pickup" });
    return;
  }
  const loaded = await loadOrder(scope, event, deps);
  if (!loaded) return;
  const { userId, zincOrderId, order } = loaded;
  const concierge = deps.db.schema("concierge");
  if (!order) {
    logEvent("tracking.event_ignored", { user_id: userId, zinc_event: event.event, order_id: null, status: null });
    return;
  }

  // Tracking on an order still placing or unconfirmed means Zinc's order.placed was lost:
  // settle it placed first, with the usual "ordered" email (tellOrdered sends it once). A card
  // order reads Zinc's charge first, so it's saved and checked against the maximum.
  if (order.status === "placing" || order.status === "unconfirmed") {
    const price = await placedPriceFor(scope, order, { provider_order_id: zincOrderId }, deps);
    const settled = await concierge.rpc("settle_order", {
      p_user_id: userId,
      p_order_id: order.id,
      p_status: "placed",
      p_failure_type: "failed",
      p_price: price,
    });
    if (settled.error) throw new Error(`Settling the order failed (${settled.error.code}).`);
    checkCharge(order, price);
    logEvent("zinc.order_settled", { user_id: userId, order_id: order.id, status: "placed" });
    await tell(deps.orderPlaced, order.round_id, userId);
  }

  const at = eventTime(event.timestamp) ?? deps.now.toISOString();
  const ids = { user_id: userId, order_id: order.id, zinc_event: event.event };

  if (event.event === "order.delivered") {
    const { data, error } = await concierge.rpc("mark_delivered", { p_user_id: userId, p_order_id: order.id, p_by: "zinc" });
    if (error) throw new Error(`Marking the order delivered failed (${error.code}).`);
    const result = data?.[0];
    if (!result?.applied) {
      const now = await concierge.rpc("order_by_reference", { p_user_id: userId, p_order_id: order.id });
      logEvent("tracking.event_ignored", { ...ids, status: now.data?.[0]?.status ?? null });
      return;
    }
    logEvent("tracking.order_updated", { ...ids, status: "delivered" });
    if (result.round_status === "delivered") await tell(deps.tellDelivered, order.round_id, userId);
    return;
  }

  let packages: TrackedPackage[] | null = null;
  let est: string | null = null;
  if (event.event === "order.estimated_delivery_updated") {
    if (!event.estimatedDelivery) {
      logEvent("tracking.event_ignored", { ...ids, reason: "no_estimate" });
      return;
    }
    // An impossible date ("2030-02-30") would make SQL's date cast throw and Zinc retry an
    // event that can never apply; this event carries nothing else, so there's nothing to save.
    est = calendarDay(event.estimatedDelivery);
    if (!est) {
      logEvent("tracking.bad_estimate", ids);
      return;
    }
  } else {
    packages = packagesFromZinc(event.trackingNumbers);
    let bad = hasBadEstimate(event.trackingNumbers);
    if ((await deps.setting("zinc_tracking_fetch_enabled")) === 1) {
      const raw = await fetchTracking(scope, userId, zincOrderId, deps);
      if (raw !== null) {
        const fetched = packagesFromZinc(raw);
        // Zinc's own order comes last, so its entry wins for a package both name.
        packages = [...packages, ...fetched];
        est = latestEstimate(fetched);
        bad ||= hasBadEstimate(raw);
      }
    }
    // packagesFromZinc already dropped those estimates; the packages are still saved.
    if (bad) logEvent("tracking.bad_estimate", ids);
  }

  const { data: status, error } = await concierge.rpc("record_tracking", {
    p_user_id: userId,
    p_order_id: order.id,
    p_shipped: event.event === "order.shipped",
    p_packages: packages ? packagesToRows(packages) : null,
    // The generated types mark every argument required; SQL reads null as "leave the estimate".
    p_est: est as string,
    p_event_at: at,
  });
  if (error) throw new Error(`Saving tracking failed (${error.code}).`);
  if (status !== "placed" && status !== "shipped") {
    logEvent("tracking.event_ignored", { ...ids, status: status ?? null });
    return;
  }
  logEvent("tracking.order_updated", { ...ids, status });
  if (status === "shipped" && deps.tellShipped) {
    try {
      await deps.tellShipped(order.id);
    } catch (e) {
      // The daily run tells it; Zinc mustn't retry an event that's done.
      logEvent("tracking.tell_deferred", { user_id: userId, order_id: order.id, ...errorFields(e) });
    }
  }
}

/**
 * Zinc's Get Order (no charge in Zinc's docs; switched off by zinc_tracking_fetch_enabled) for
 * the carrier's estimate and Zinc's tracking link. Null on any failure: the event's own
 * packages are saved without an estimate, and a later event or the daily run catches up.
 */
async function fetchTracking(scope: WebhookScope, userId: string, zincOrderId: string, deps: TrackingDeps): Promise<unknown> {
  try {
    // The app's key.
    const key = await scope.key();
    if (!key) return null;
    const order = await getOrder(deps.http, key, zincOrderId, zincTracking);
    return order.tracking_numbers ?? [];
  } catch (error) {
    logEvent("tracking.estimate_fetch_failed", { user_id: userId, ...errorFields(error) });
    return null;
  }
}

async function tell(fn: ((roundId: string) => Promise<unknown>) | undefined, roundId: string, userId: string): Promise<void> {
  if (!fn) return;
  try {
    await fn(roundId);
  } catch (e) {
    // The daily run retries the email; Zinc mustn't retry an event that's done.
    logEvent("tracking.tell_deferred", { user_id: userId, round_id: roundId, ...errorFields(e) });
  }
}
