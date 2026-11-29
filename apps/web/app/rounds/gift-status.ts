import { shortDate } from "@/lib/occasion-format";
import { money } from "@/app/people/[id]/money";

// Where a bought gift ended up, in the same words on the round screen and in past gifts.

/** Zinc's own refund amount; without one, no amount (never what we were charged). */
export function storeCancelledText(refundCents: number | null): string {
  const amount = refundCents !== null && refundCents > 0 ? `${money(refundCents)} back in Zinc` : "the money is back in Zinc";
  return `The store cancelled it · ${amount}`;
}

/** A failed card order, by why it failed: nothing was charged (a pending hold drops off). */
const CARD_FAILED: Record<string, string> = {
  price_up: "The price went up · nothing was charged",
  out_of_stock: "It's out of stock · nothing was charged",
  too_late: "It can't arrive in time · nothing was charged",
  address_withdrawn: "The address isn't shared any more · nothing was charged",
  address_rejected: "The store couldn't ship there · nothing was charged",
  card_needed: "Your card couldn't be charged · nothing was bought",
  // Charged, then refunded in full by the store's cancel.
  store_cancelled: "The store cancelled it · refunded to your card",
};

/** A failed order's line on the round screen. A wallet order keeps its Zinc wording. */
export function failedOrderText(order: { failureType: string | null; fundingMode?: string; refundCents: number | null }): string {
  if (order.fundingMode !== "connect") return storeCancelledText(order.refundCents);
  return CARD_FAILED[order.failureType ?? ""] ?? "The store couldn't take the order · nothing was charged";
}

export function deliveredText(deliveredAt: string | null): string {
  return deliveredAt ? `Delivered ${shortDate(deliveredAt.slice(0, 10))}` : "Delivered";
}
