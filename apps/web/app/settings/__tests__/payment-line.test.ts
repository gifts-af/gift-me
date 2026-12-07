import { describe, expect, it } from "vitest";
import type { CardPayment } from "@/modules/concierge";
import { paymentDate, paymentLine, receiptFee } from "../payment-line";

// What each Payments row says: the amount actually charged and its status in plain words.

const BASE: CardPayment = {
  id: "o1",
  roundId: "r1",
  title: "Cake tester",
  personName: "Jenn",
  status: "placed",
  failureType: null,
  failureCode: null,
  createdAt: "2026-12-03T15:00:00Z",
  placedAt: "2026-12-03T15:01:00Z",
  deliveredAt: null,
  subtotalCents: 1040,
  shippingCents: 0,
  taxCents: 60,
  goodsCents: 1100,
  chargedCents: 1333,
  maxChargeCents: 1500,
  refundCents: null,
  fees: { marginCents: 50, zincFeeCents: 100, cardFeeBps: 290, cardFeeFixedCents: 30 },
  feeParts: { aiCents: 30, runningCents: 20 },
};
const line = (o: Partial<CardPayment>) => paymentLine({ ...BASE, ...o });

describe("paymentLine", () => {
  it("a placed, shipped or delivered order shows what was charged", () => {
    expect(line({})).toEqual({ amount: "$13.33", status: "Charged · Ordered", charged: true });
    expect(line({ status: "shipped" }).status).toBe("Charged · On its way");
    expect(line({ status: "delivered" }).status).toBe("Charged · Delivered");
  });

  it("a failed order is $0, not charged, with why", () => {
    const failed = { status: "failed", chargedCents: null, goodsCents: null };
    expect(line({ ...failed, failureType: "failed" })).toEqual({ amount: "$0", status: "Not charged · Store couldn't buy", charged: false });
    expect(line({ ...failed, failureType: "out_of_stock" }).status).toBe("Not charged · No longer available");
    expect(line({ ...failed, failureType: "price_up" }).status).toBe("Not charged · Price went up");
    expect(line({ ...failed, failureType: "card_needed" }).status).toBe("Not charged · Card couldn't be charged");
    expect(line({ ...failed, failureType: "failed", failureCode: "retailer_unavailable" }).status).toBe("Not charged · Store not taking orders");
    expect(line({ ...failed, failureType: "failed", failureCode: "invalid_phone_number" }).status).toBe("Not charged · Phone number refused");
    expect(line({ ...failed, failureType: "something_new" }).status).toBe("Not charged · Not ordered");
    expect(line({ status: "cancelled", chargedCents: null }).status).toBe("Not charged · Cancelled");
  });

  it("while it's being ordered the card is held up to the most it can cost", () => {
    expect(line({ status: "placing", chargedCents: null })).toEqual({ amount: "Held up to $15", status: "Being ordered", charged: false });
    expect(line({ status: "unconfirmed", chargedCents: null }).amount).toBe("Held up to $15");
  });

  it("an approved gift not sent yet isn't charged", () => {
    expect(line({ status: "held", chargedCents: null })).toEqual({ amount: "$0", status: "Not charged yet · Waiting to order", charged: false });
  });

  it("placed without the exact charge yet is still charged, up to the most it could be", () => {
    expect(line({ chargedCents: null })).toEqual({ amount: "Up to $15", status: "Charged · Ordered", charged: true });
    expect(line({ status: "delivered", chargedCents: null }).status).toBe("Charged · Delivered");
  });

  it("an order the store cancelled is refunded to the card in full, never Zinc's wallet figure", () => {
    const cancelled = { status: "failed", failureType: "store_cancelled" };
    expect(line({ ...cancelled, refundCents: 1100 })).toEqual({ amount: "$13.33", status: "Refunded in full · Store cancelled", charged: true });
    // Cancelled while still placing: no charge figure saved, still refunded.
    expect(line({ ...cancelled, chargedCents: null })).toEqual({ amount: "Refunded", status: "Refunded in full · Store cancelled", charged: true });
    expect(line({ status: "refunded", refundCents: 500 }).status).toBe("Refunded in full");
  });
});

describe("paymentDate", () => {
  const now = new Date("2026-12-04T12:00:00Z");
  it("is the day in the buyer's time zone, with the year only when it isn't this year", () => {
    expect(paymentDate("2026-12-04T03:00:00Z", "America/New_York", now)).toBe("Dec 3");
    expect(paymentDate("2026-12-04T03:00:00Z", "UTC", now)).toBe("Dec 4");
    expect(paymentDate("2025-06-01T15:00:00Z", "America/New_York", now)).toBe("Jun 1, 2025");
  });
});

describe("receiptFee", () => {
  const today = { label: "GiftsAF fee", pricingNote: "At cost", zincFeeCents: 999, aiCents: 30, runningCents: 20, cardFeeBps: 1, cardFeeFixedCents: 1 };
  it("shows every part the order was charged, with today's words", () => {
    expect(receiptFee(today, BASE)).toEqual({ ...today, zincFeeCents: 100, aiCents: 30, runningCents: 20, cardFeeBps: 290, cardFeeFixedCents: 30 });
  });
  it("keeps the charged AI and hosting parts after the settings change", () => {
    // Charged at 65 + 35; the settings have since dropped to 25 + 20.
    const charged: CardPayment = { ...BASE, fees: { ...BASE.fees!, marginCents: 100 }, feeParts: { aiCents: 65, runningCents: 35 } };
    const f = receiptFee({ ...today, aiCents: 25, runningCents: 20 }, charged);
    expect(f).toMatchObject({ aiCents: 65, runningCents: 35, zincFeeCents: 100 });
  });
  it("gives no breakdown when the order's parts aren't known, so the fee shows as one line", () => {
    expect(receiptFee(today, { ...BASE, feeParts: null })).toBeNull();
    expect(receiptFee(today, { ...BASE, fees: null })).toBeNull();
  });
});
