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
  out_of_stock: "It isn't available any more · nothing was charged",
  too_late: "It can't arrive in time · nothing was charged",
  address_withdrawn: "The address isn't shared any more · nothing was charged",
  address_rejected: "The store couldn't ship there · nothing was charged",
  card_needed: "Your card couldn't be charged · nothing was bought",
  // Charged, then refunded in full by the store's cancel.
  store_cancelled: "The store cancelled it · refunded to your card",
};

/**
 * Zinc's failure codes we have words for, on a card order the store couldn't take (failure type
 * `failed`): the round screen's line and the fix page's title. Any other code reads as the plain
 * store failure. retailer_unavailable: Zinc isn't placing orders at that store for now, and never
 * tried this one; invalid_phone_number: the store refused the buyer's phone, ours to name, since
 * Zinc says only validation_error (design/operations.md > Card failure codes).
 */
export const CARD_CODE_TITLE: Record<string, string> = {
  retailer_unavailable: "The store isn't taking orders through us right now",
  invalid_phone_number: "Check your phone number in Settings",
};

/** Where the buyer fixes their phone: Settings > Paying for gifts. */
export const PHONE_SETTINGS = "/settings/paying";

/** A failed order's line on the round screen. A wallet order keeps its Zinc wording. */
export function failedOrderText(order: {
  failureType: string | null;
  failureCode?: string | null;
  fundingMode?: string;
  refundCents: number | null;
}): string {
  if (order.fundingMode !== "connect") return storeCancelledText(order.refundCents);
  const byCode = order.failureType === "failed" ? CARD_CODE_TITLE[order.failureCode ?? ""] : undefined;
  if (byCode) return `${byCode} · nothing was charged`;
  return CARD_FAILED[order.failureType ?? ""] ?? "The store couldn't take the order · nothing was charged";
}

export function deliveredText(deliveredAt: string | null): string {
  return deliveredAt ? `Delivered ${shortDate(deliveredAt.slice(0, 10))}` : "Delivered";
}
