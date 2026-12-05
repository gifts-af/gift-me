// The tax estimate's arithmetic. The rate for an address is picked in the database
// (concierge.tax_rate_bps); this only applies it. Whole cents and basis points, halves
// rounded up, so it matches concierge.tax_cents in SQL to the cent.

/** Where a rate came from: the buyer's past order to that ZIP, the state table, or the flat setting. */
export type TaxSource = "learned" | "state" | "flat";
export type TaxRate = { bps: number; source: TaxSource };

const BPS = 10000;

/** (a × b + d div 2) div d for whole a, b ≥ 0 and whole d > 0: halves round up. Throws RangeError otherwise. */
export function mulDivHalfUp(a: number, b: number, d: number): number {
  if (!Number.isInteger(a) || a < 0) throw new RangeError(`a must be a whole number, 0 or more; got ${a}`);
  if (!Number.isInteger(b) || b < 0) throw new RangeError(`b must be a whole number, 0 or more; got ${b}`);
  if (!Number.isInteger(d) || d <= 0) throw new RangeError(`d must be a whole number above 0; got ${d}`);
  const n = a * b + Math.floor(d / 2);
  if (!Number.isSafeInteger(n)) throw new RangeError(`${a} × ${b} is too large to work out exactly`);
  return Math.floor(n / d);
}

/** mulDivHalfUp(priceCents, rateBps, 10000). */
export function taxCentsAt(priceCents: number, rateBps: number): number {
  return mulDivHalfUp(priceCents, rateBps, BPS);
}

/**
 * The idea at a new rate: tax on the price alone; goods = price + shipping + tax; total = goods +
 * the fee already in it, totalCents − goodsCents. That's the fee approve_round checks re-priced
 * totals against, and the one reprice_person_ideas keeps.
 */
export function repricedAt(
  i: { priceCents: number; shippingCents: number; goodsCents: number; totalCents: number },
  rateBps: number,
): { taxCents: number; goodsCents: number; totalCents: number } {
  const taxCents = taxCentsAt(i.priceCents, rateBps);
  const goodsCents = i.priceCents + i.shippingCents + taxCents;
  const feeCents = i.totalCents - i.goodsCents;
  return { taxCents, goodsCents, totalCents: goodsCents + feeCents };
}
