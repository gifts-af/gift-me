// Which of Zinc's error codes mean the buyer's card was refused, and what failure each Zinc
// code becomes on our order. Shared by every place that fails an order from Zinc's answer: a
// first 4xx, an order found already failed, the sweep, and a webhook event.

/**
 * Zinc's documented card-payment codes (assumption A1 until a real decline): the bank or Stripe
 * refused the buyer's card. `payment_declined` is the store refusing payment, not the bank, so it
 * isn't one.
 */
export const CARD_CODES: readonly string[] = ["payment_failed", "invalid_payment_method", "insufficient_funds"];

/**
 * Codes that describe our own Zinc account or our own bug, never the buyer's card, so a new card
 * can't fix them: `card_verification_required` (Zinc accounts under 14 days old), `stripe_error`
 * (Zinc's link to Stripe is broken), `payment_method_required` (we sent no payment), and the two
 * we raise ourselves before sending (`payment_missing`, `app_key_missing`). On a card order these
 * are handled like the app key being refused: the round is held paused and the owner alerted.
 */
export const ACCOUNT_CODES: readonly string[] = [
  "card_verification_required",
  "stripe_error",
  "payment_method_required",
  "payment_missing",
  "app_key_missing",
];

export function isCardCode(code: string | undefined): boolean {
  return code !== undefined && CARD_CODES.includes(code);
}

export function isAccountCode(code: string | undefined): code is string {
  return code !== undefined && ACCOUNT_CODES.includes(code);
}

/**
 * Codes saying this item can't be bought now, whatever the store's exact reason, so the buyer's
 * next step is another gift: the request error `out_of_stock` and `unsupported_product`, and Zinc
 * v2's order failures for a product gone, unavailable, or without the variant or quantity asked
 * for (docs/v2 Error Handling > Order Processing Errors). Codes about our own request (a missing
 * variant, a bad URL) stay plain failures.
 */
const UNAVAILABLE_CODES: readonly string[] = [
  "out_of_stock",
  "unsupported_product",
  "product_out_of_stock",
  "product_unavailable",
  "product_not_found",
  "product_variant_unavailable",
  "product_quantity_unavailable",
];

/**
 * Codes saying the store won't ship to the address, so the buyer's next step is another address:
 * the request error `invalid_shipping_address` and Zinc v2's order failures
 * `shipping_address_invalid` and `shipping_unavailable`.
 */
const ADDRESS_CODES: readonly string[] = ["invalid_shipping_address", "shipping_address_invalid", "shipping_unavailable"];

/**
 * Zinc's error type to the failure type our SQL takes. A card code is `card_declined`
 * (fail_order_row ends it as card_needed and clears the card if it's still the saved one). An
 * account code found on an order Zinc already ended is a plain failure (the caller alerts the
 * owner). Anything unknown is a plain failure.
 */
export function failureTypeFor(code: string | undefined): string {
  if (code === undefined) return "failed";
  if (isCardCode(code)) return "card_declined";
  if (code === "max_price_exceeded") return "price_up";
  if (UNAVAILABLE_CODES.includes(code)) return "out_of_stock";
  if (ADDRESS_CODES.includes(code)) return "invalid_shipping_address";
  return "failed";
}

/**
 * The failure code saved on an order Zinc refused for the buyer's phone (ZincError.phoneRefused).
 * Ours, not Zinc's: Zinc says only `validation_error`, which alone could be anything.
 */
export const PHONE_REFUSED = "invalid_phone_number";
