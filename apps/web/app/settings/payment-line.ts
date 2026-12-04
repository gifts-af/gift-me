import type { FeeInputs } from "@gifts-af/core";
import { money } from "@/app/people/[id]/money";
import type { CardPayment, FeeSheet } from "@/modules/concierge";

// What a Payments row says: the amount actually charged and a short status in plain words. A
// failed order was never charged (a pending hold drops off), so it reads $0.

export type PaymentLine = { amount: string; status: string; charged: boolean };

/** Why a card order wasn't bought, in a few words. */
const NOT_BOUGHT: Record<string, string> = {
  failed: "Store couldn't buy",
  price_up: "Price went up",
  out_of_stock: "Out of stock",
  too_late: "Couldn't arrive in time",
  invalid_shipping_address: "Address problem",
  address_withdrawn: "Address no longer shared",
  address_rejected: "Store couldn't ship there",
  card_needed: "Card couldn't be charged",
  held_expired: "Not ordered in time",
  cancelled: "Cancelled",
  round_closed: "Cancelled",
  store_cancelled: "Store cancelled",
};

/** Zinc's failure codes we have short words for (as gift-status.ts's CARD_CODE_TITLE). */
const NOT_BOUGHT_CODE: Record<string, string> = {
  retailer_unavailable: "Store not taking orders",
};

const CHARGED_STATUS: Record<string, string> = {
  placed: "Ordered",
  shipped: "On its way",
  delivered: "Delivered",
};

/**
 * A card order the store cancelled after it was placed is refunded to the card in full, fee
 * included (as the cancel email says). refund_cents is Zinc's wallet figure, never the card's,
 * so it isn't shown for a card order.
 */
export function refundedInFull(p: CardPayment): boolean {
  return p.status === "refunded" || (p.status === "failed" && p.failureType === "store_cancelled");
}

/** What the card was charged, or the most it could be when the store hasn't said the exact figure. */
export function chargedText(p: CardPayment): string {
  if (p.chargedCents !== null) return money(p.chargedCents);
  return p.maxChargeCents !== null ? `Up to ${money(p.maxChargeCents)}` : "Charged";
}

export function paymentLine(p: CardPayment): PaymentLine {
  if (p.status === "held") return { amount: "$0", status: "Not charged yet · Waiting to order", charged: false };
  if (p.status === "placing" || p.status === "unconfirmed") {
    return { amount: p.maxChargeCents !== null ? `Held up to ${money(p.maxChargeCents)}` : "$0", status: "Being ordered", charged: false };
  }
  // Placed is charged, even before the exact figure is known (settle_order needs Zinc's total).
  if (CHARGED_STATUS[p.status]) return { amount: chargedText(p), status: `Charged · ${CHARGED_STATUS[p.status]}`, charged: true };
  if (refundedInFull(p)) {
    return { amount: p.chargedCents !== null ? money(p.chargedCents) : "Refunded", status: p.failureType === "store_cancelled" ? "Refunded in full · Store cancelled" : "Refunded in full", charged: true };
  }
  const why = p.status === "failed" ? reason(p) : p.status === "cancelled" ? "Cancelled" : "Not ordered";
  return { amount: "$0", status: `Not charged · ${why}`, charged: false };
}

function reason(p: CardPayment): string {
  const byCode = p.failureType === "failed" ? NOT_BOUGHT_CODE[p.failureCode ?? ""] : undefined;
  return byCode ?? NOT_BOUGHT[p.failureType ?? ""] ?? "Not ordered";
}

/** "Dec 3" in the buyer's time zone, with the year when it isn't this year there. */
export function paymentDate(iso: string, timeZone: string, now: Date): string {
  const parts = (d: Date) => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric", year: "numeric" }).formatToParts(d).map((x) => [x.type, x.value]));
  const at = parts(new Date(iso));
  return at.year === parts(now).year ? `${at.month} ${at.day}` : `${at.month} ${at.day}, ${at.year}`;
}

/**
 * The fee breakdown for a receipt: the fees the order was charged with, today's words. The order
 * keeps its margin as one figure; today's AI and running parts split it while they still add up
 * to it, else running is capped and AI takes the rest, so the parts always total what was charged.
 */
export function receiptFee(today: FeeSheet, saved: FeeInputs): FeeSheet {
  const split = today.aiCents + today.runningCents === saved.marginCents;
  const runningCents = split ? today.runningCents : Math.min(today.runningCents, saved.marginCents);
  return {
    ...today,
    zincFeeCents: saved.zincFeeCents,
    aiCents: saved.marginCents - runningCents,
    runningCents,
    cardFeeBps: saved.cardFeeBps,
    cardFeeFixedCents: saved.cardFeeFixedCents,
  };
}
