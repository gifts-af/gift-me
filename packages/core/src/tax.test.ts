import { describe, expect, it } from "vitest";
import { mulDivHalfUp, repricedAt, taxCentsAt } from "./tax";

describe("taxCentsAt", () => {
  it.each([
    [5000, 957, 479],
    [5000, 820, 410],
    [5000, 800, 400],
    [5000, 0, 0],
    [5000, 854, 427],
    [9000, 1013, 912],
    [9000, 903, 813],
    // State rates with the 100 bps safety buffer.
    [5000, 920, 460],
    [5000, 954, 477],
    [5000, 1057, 529],
    [9000, 1113, 1002],
    [9000, 1003, 903],
  ])("taxes %i cents at %i bps as %i cents", (price, bps, tax) => {
    expect(taxCentsAt(price, bps)).toBe(tax);
  });

  it("agrees with the old flat Math.round at 8% (800 bps)", () => {
    for (const price of [1, 6, 7, 99, 1250, 1999, 4321, 123457]) {
      expect(taxCentsAt(price, 800)).toBe(Math.round((price * 8) / 100));
    }
  });

  it("rejects fractions and negatives", () => {
    expect(() => taxCentsAt(10.5, 800)).toThrow(RangeError);
    expect(() => taxCentsAt(-1, 800)).toThrow(RangeError);
    expect(() => taxCentsAt(1000, 8.5)).toThrow(RangeError);
    expect(() => taxCentsAt(1000, -1)).toThrow(RangeError);
  });
});

describe("mulDivHalfUp", () => {
  it("rounds a half up", () => {
    expect(mulDivHalfUp(1, 1, 2)).toBe(1);
    expect(mulDivHalfUp(5000, 957, 10000)).toBe(479); // 478.5
  });

  it("rounds below a half down", () => {
    expect(mulDivHalfUp(1, 1, 3)).toBe(0);
    expect(mulDivHalfUp(2, 1, 3)).toBe(1);
  });

  it("works out the learned rate the SQL way: $3.10 on $40.00 is 775 bps", () => {
    expect(mulDivHalfUp(310, 10000, 4000)).toBe(775);
  });

  it("throws RangeError for negatives, fractions and a zero or negative divisor", () => {
    expect(() => mulDivHalfUp(-1, 1, 2)).toThrow(RangeError);
    expect(() => mulDivHalfUp(1, -1, 2)).toThrow(RangeError);
    expect(() => mulDivHalfUp(1.5, 1, 2)).toThrow(RangeError);
    expect(() => mulDivHalfUp(1, 1.5, 2)).toThrow(RangeError);
    expect(() => mulDivHalfUp(1, 1, 0)).toThrow(RangeError);
    expect(() => mulDivHalfUp(1, 1, -2)).toThrow(RangeError);
    expect(() => mulDivHalfUp(1, 1, 2.5)).toThrow(RangeError);
  });

  it("throws rather than lose precision past safe integers", () => {
    expect(() => mulDivHalfUp(Number.MAX_SAFE_INTEGER, 10000, 10000)).toThrow(RangeError);
  });
});

describe("repricedAt", () => {
  it("re-prices a $50.00 idea saved at 8% to 8.54%, keeping the fee in its total", () => {
    expect(repricedAt({ priceCents: 5000, shippingCents: 0, goodsCents: 5400, totalCents: 5500 }, 854)).toEqual({
      taxCents: 427,
      goodsCents: 5427,
      totalCents: 5527,
    });
  });

  it("adds shipping to goods but never taxes it", () => {
    expect(repricedAt({ priceCents: 9000, shippingCents: 599, goodsCents: 10319, totalCents: 10419 }, 1003)).toEqual({
      taxCents: 903,
      goodsCents: 10502,
      totalCents: 10602,
    });
  });

  it("re-prices to 0 for a state with no sales tax", () => {
    expect(repricedAt({ priceCents: 5000, shippingCents: 0, goodsCents: 5400, totalCents: 5500 }, 0)).toEqual({
      taxCents: 0,
      goodsCents: 5000,
      totalCents: 5100,
    });
  });

  it("keeps the fee as the total less the goods, the fee approve_round checks against, when goods isn't price + shipping + tax", () => {
    // Saved goods 5450 on a $50.00 price with $4.00 tax: the fee in the 5600 total is 150.
    expect(repricedAt({ priceCents: 5000, shippingCents: 0, goodsCents: 5450, totalCents: 5600 }, 1003)).toEqual({
      taxCents: 502,
      goodsCents: 5502,
      totalCents: 5652,
    });
  });
});
