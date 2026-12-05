// Who pays and with which fees: the whole charge a card buyer sees and is judged on, and the
// caps that keep it there (AC-4, AC-5, AC-15). Pure math; the database side is in
// approval-db.test.ts and replace.test.ts.
import { describe, expect, it } from "vitest";
import { chargeCents, goodsCapCents, type FeeInputs } from "@gifts-af/core";
import { capsForPayer, ideaTotalCents, listBuyCapsForPayer, pricePicksAt, type Payer } from "../purchase/payer";
import { recheckedCaps } from "../purchase/place";
import type { OrderRow, RoundRow } from "../purchase/store";

const F: FeeInputs = { marginCents: 100, zincFeeCents: 100, cardFeeBps: 290, cardFeeFixedCents: 30 };
const card: Payer = { mode: "connect", fees: F };
const wallet: Payer = { mode: "zinc_wallet", feeCents: 100 };

describe("ideaTotalCents", () => {
  it("is the saved wallet total for a wallet buyer", () => {
    expect(ideaTotalCents({ goods_cents: 2259, est_total_cents: 2359 }, wallet)).toBe(2359);
  });
  it("is the whole charge, fee included, for a card buyer", () => {
    expect(ideaTotalCents({ goods_cents: 2259, est_total_cents: 2359 }, card)).toBe(2564);
  });
  it("refuses a card total for an idea with no goods saved", () => {
    expect(() => ideaTotalCents({ goods_cents: null, est_total_cents: 2359 }, card)).toThrow();
  });
});

describe("capsForPayer", () => {
  const account = { over_budget_pct: 20 };

  it("keeps every price up to the cap within the most shown (goods $22.59, 10% margin)", () => {
    const fit = capsForPayer({ budget_cents: null }, [2564], account, false, card, 10, 0);
    if (typeof fit === "string") throw new Error(fit);
    expect(fit.maxCharges).toEqual([chargeCents(fit.caps[0], F)]);
    expect(fit.neverMoreThanCents).toBe(fit.maxCharges![0]);
    expect(fit.neverMoreThanCents).toBeLessThanOrEqual(Math.floor((2564 * 110) / 100));
    for (let g = 1; g <= fit.caps[0]; g++) expect(chargeCents(g, F)).toBeLessThanOrEqual(fit.neverMoreThanCents);
  });

  it("counts the GiftsAF fee against the budget: $22.59 is over $25 by card, within it by wallet", () => {
    expect(capsForPayer({ budget_cents: 2500 }, [2564], account, false, card, 10, 0)).toBe("needs_confirmation");
    expect(capsForPayer({ budget_cents: 2500 }, [2359], account, false, wallet, 10, 0)).toMatchObject({ caps: [2400], maxCharges: null });
  });

  it("keeps two picks together within the ceiling", () => {
    const totals = [chargeCents(2259, F), chargeCents(2000, F)];
    const fit = capsForPayer({ budget_cents: 6000 }, totals, account, false, card, 10, 0);
    if (typeof fit === "string") throw new Error(fit);
    expect(fit.maxCharges!.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(6000);
    expect(fit.neverMoreThanCents).toBeLessThanOrEqual(6000);
  });

  it("counts what the round's other orders already hold", () => {
    expect(capsForPayer({ budget_cents: 3000 }, [2564], { over_budget_pct: 0 }, false, card, 10, 1000)).toBe("over_budget");
  });

  it("is today's capsFor for a wallet buyer", () => {
    expect(capsForPayer({ budget_cents: 10000 }, [4200], account, false, wallet, 10, 0)).toEqual({
      caps: [Math.floor((4200 * 110) / 100) - 100],
      maxCharges: null,
      neverMoreThanCents: Math.floor((4200 * 110) / 100),
    });
  });

  it("is over budget when the ceiling can't even cover the fees", () => {
    expect(capsForPayer({ budget_cents: null }, [200], account, false, card, 0, 0)).toBe("over_budget");
  });
});

describe("a card buyer's cap: today's price plus the margin, plus the fee at that price", () => {
  // Today's fee settings: 25 + 20 cents of GiftsAF's own, Zinc's $1, 2.9% + 30 cents for the card.
  const now: FeeInputs = { marginCents: 45, zincFeeCents: 100, cardFeeBps: 290, cardFeeFixedCents: 30 };
  const byCard: Payer = { mode: "connect", fees: now };
  const account = { over_budget_pct: 20 };

  it("a $10.64 gift well within a $100 budget: never more than the fee on $11.70, not the budget", () => {
    const total = chargeCents(1064, now);
    expect(total).toBe(1277);
    const fit = capsForPayer({ budget_cents: 10000 }, [total], account, false, byCard, 10, 0);
    if (typeof fit === "string") throw new Error(fit);
    expect(fit.caps).toEqual([1170]);
    expect(fit.maxCharges).toEqual([chargeCents(1170, now)]);
    expect(fit.neverMoreThanCents).toBe(1386);
  });

  it("each of several picks gets its own price plus the margin", () => {
    const totals = [chargeCents(2259, now), chargeCents(1064, now)];
    const fit = capsForPayer({ budget_cents: 20000 }, totals, account, false, byCard, 10, 0);
    if (typeof fit === "string") throw new Error(fit);
    expect(fit.caps).toEqual([Math.floor((2259 * 110) / 100), 1170]);
    expect(fit.neverMoreThanCents).toBe(chargeCents(Math.floor((2259 * 110) / 100), now) + chargeCents(1170, now));
  });

  it("a tight budget still wins over the margin", () => {
    const total = chargeCents(1064, now);
    const fit = capsForPayer({ budget_cents: 1300 }, [total], account, false, byCard, 10, 0);
    if (typeof fit === "string") throw new Error(fit);
    expect(fit.neverMoreThanCents).toBeLessThanOrEqual(1300);
    expect(fit.caps[0]).toBeLessThan(1170);
  });

  it("a list-bought gift is capped the same way", () => {
    expect(listBuyCapsForPayer(chargeCents(1064, now), byCard, 10, null)).toEqual({ caps: [1170], maxCharges: [1386], neverMoreThanCents: 1386 });
  });
});

describe("recheckedCaps for a card order", () => {
  const round: RoundRow = {
    id: "r1",
    user_id: "u1",
    person_id: "p1",
    occasion_id: "o1",
    occasion_date: "2030-12-25",
    ship_by_deadline: "2030-12-18",
    budget_cents: 3000,
    status: "needs_attention",
    attention_reason: "retry",
    locked_until: null,
    closed_at: null,
  };
  const order = (o: Partial<OrderRow>): OrderRow => ({
    id: "o1",
    idea_id: "i1",
    status: "held",
    hold_reason: "retry",
    max_price_cents: 2400,
    fee_cents: 0,
    total_cents: null,
    idempotency_key: "k",
    gift_message: null,
    ship_to: "recipient",
    address_source: "own",
    address_owner_id: null,
    created_at: "2030-01-01T00:00:00Z",
    funding_mode: "connect",
    margin_cents: F.marginCents,
    zinc_fee_cents: F.zincFeeCents,
    card_fee_bps: F.cardFeeBps,
    card_fee_fixed_cents: F.cardFeeFixedCents,
    payment_method_id: "pm_1",
    list_buy: false,
    max_charge_cents: null,
    ...o,
  });

  it("uses the fees the order was approved with, not today's, and never goes above the saved cap", () => {
    const savedCap = goodsCapCents(3000, F);
    const held = order({ max_price_cents: savedCap, fee_cents: chargeCents(savedCap, F) - savedCap });
    const ideas = new Map([["i1", { goods_cents: 2259, est_total_cents: 2359 }]]);
    const [cap] = recheckedCaps(round, [held], [held], ideas, 20, 10);
    const charge = chargeCents(2259, F);
    // Within the $30 budget: the price plus 10%, plus the fee at that price, fits.
    expect(charge).toBeLessThanOrEqual(3000);
    expect(cap).toBe(Math.min(savedCap, Math.floor((2259 * 110) / 100)));
    expect(chargeCents(cap, F)).toBeLessThanOrEqual(3000);

    // A $26 budget binds: the goods cap comes from the budget at the fees the order was saved
    // with, never today's.
    const tight = { ...round, budget_cents: 2600 };
    const cheap = { ...F, marginCents: 0 };
    const old = order({ margin_cents: 0, max_price_cents: goodsCapCents(2600, cheap) });
    const [oldCap] = recheckedCaps(tight, [old], [old], ideas, 20, 10);
    expect(oldCap).toBe(goodsCapCents(2600, cheap));
    const now = order({ max_price_cents: goodsCapCents(2600, F) });
    const [nowCap] = recheckedCaps(tight, [now], [now], ideas, 20, 10);
    expect(nowCap).toBe(goodsCapCents(2600, F));
    expect(oldCap).not.toBe(nowCap);
  });

  it("re-checks two picks at placing to the caps they were approved at, not lower (prod fees, $32 budget)", () => {
    const now: FeeInputs = { marginCents: 45, zincFeeCents: 100, cardFeeBps: 290, cardFeeFixedCents: 30 };
    const tight = { ...round, budget_cents: 3200 };
    const totals = [chargeCents(1300, now), chargeCents(1300, now)];
    const fit = capsForPayer(tight, totals, { over_budget_pct: 20 }, false, { mode: "connect", fees: now }, 10, 0);
    if (typeof fit === "string") throw new Error(fit);
    const saved = (id: string, ideaId: string, cap: number) =>
      order({ id, idea_id: ideaId, max_price_cents: cap, fee_cents: chargeCents(cap, now) - cap, margin_cents: 45, max_charge_cents: chargeCents(cap, now) });
    const held = [saved("o1", "i1", fit.caps[0]), saved("o2", "i2", fit.caps[1])];
    const ideas = new Map([
      ["i1", { goods_cents: 1300, est_total_cents: 1400 }],
      ["i2", { goods_cents: 1300, est_total_cents: 1400 }],
    ]);
    expect(recheckedCaps(tight, held, held, ideas, 20, 10)).toEqual(fit.caps);
  });

  it("keeps the saved cap when the idea has no goods saved", () => {
    const held = order({ max_price_cents: 2000 });
    expect(recheckedCaps(round, [held], [held], new Map([["i1", { goods_cents: null, est_total_cents: 2359 }]]), 20, 10)).toEqual([2000]);
  });

  it("is unchanged for a wallet order", () => {
    const held = order({ funding_mode: "zinc_wallet", fee_cents: 100, max_price_cents: 2900, margin_cents: null, zinc_fee_cents: null, card_fee_bps: null, card_fee_fixed_cents: null });
    const ideas = new Map([["i1", { goods_cents: 2259, est_total_cents: 2359 }]]);
    expect(recheckedCaps(round, [held], [held], ideas, 20, 10)).toEqual([Math.min(2900, Math.floor((2359 * 110) / 100) - 100)]);
  });

  // ─── list-bought orders (T104): their own cap, never the round's budget ───

  /** A list buy approved at goods `goods`: its cap and the M it was shown. */
  const listBought = (goods: number, o: Partial<OrderRow> = {}) => {
    const fit = listBuyCapsForPayer(chargeCents(goods, F), card, 10, null);
    if (typeof fit === "string") throw new Error(fit);
    const cap = fit.caps[0];
    return order({ list_buy: true, max_price_cents: cap, max_charge_cents: chargeCents(cap, F), fee_cents: chargeCents(cap, F) - cap, ...o });
  };
  const roundOrder = () => {
    const cap = goodsCapCents(2900, F);
    return order({ id: "o2", idea_id: "i2", max_price_cents: cap, fee_cents: chargeCents(cap, F) - cap });
  };
  const two = new Map([
    ["i1", { goods_cents: 2500, est_total_cents: 2600 }],
    ["i2", { goods_cents: 2200, est_total_cents: 2300 }],
  ]);

  it("a lone list buy over the round's budget, re-checked 1 cent higher inside M, keeps its cap", () => {
    // $50 of goods on a $30 budget: the round's budget never caps it.
    const held = listBought(5000);
    const ideas = new Map([["i1", { goods_cents: 5001, est_total_cents: 5101 }]]);
    expect(recheckedCaps(round, [held], [held], ideas, 0, 10)).toEqual([held.max_price_cents]);
  });

  it("never lets a list buy go above the M it was shown, whatever the re-quote", () => {
    const held = listBought(1000);
    const ideas = new Map([["i1", { goods_cents: 2000, est_total_cents: 2100 }]]);
    const [cap] = recheckedCaps(round, [held], [held], ideas, 0, 10);
    expect(cap).toBeLessThanOrEqual(held.max_price_cents);
    expect(chargeCents(cap, F)).toBeLessThanOrEqual(held.max_charge_cents!);
  });

  it("a list buy and a round order held together don't squeeze each other", () => {
    const r = roundOrder();
    const list = listBought(2500);
    const alone = recheckedCaps(round, [r], [r], two, 20, 10);
    expect(recheckedCaps(round, [list, r], [list, r], two, 20, 10)).toEqual([list.max_price_cents, alone[0]]);
  });

  it("a placed list buy isn't counted against a held round order", () => {
    const r = roundOrder();
    const placed = listBought(2500, { status: "placed" });
    expect(recheckedCaps(round, [r], [placed, r], two, 20, 10)).toEqual(recheckedCaps(round, [r], [r], two, 20, 10));
  });
});

describe("listBuyCapsForPayer: a list-bought gift's own cap (T104)", () => {
  it("is the price plus the margin, and a re-quote never goes above the Most you'll pay shown (AC-7)", () => {
    const charge = chargeCents(1000, F);
    const free = listBuyCapsForPayer(charge, card, 10, null);
    if (typeof free === "string") throw new Error(free);
    expect(free.caps).toEqual([1100]);
    expect(free.neverMoreThanCents).toBe(chargeCents(free.caps[0], F));
    const later = listBuyCapsForPayer(Math.floor(charge * 1.02), card, 10, free.neverMoreThanCents);
    if (typeof later === "string") throw new Error(later);
    expect(later.neverMoreThanCents).toBeLessThanOrEqual(free.neverMoreThanCents);
  });

  it("knows no budget: a $300 gift gets its cap", () => {
    expect(listBuyCapsForPayer(30000, card, 10, null)).toMatchObject({ caps: [Math.floor((goodsCapCents(30000, F) * 110) / 100)] });
  });

  it("is the cap less the fee for a wallet buyer", () => {
    expect(listBuyCapsForPayer(4200, wallet, 10, null)).toEqual({
      caps: [Math.floor((4200 * 110) / 100) - 100],
      maxCharges: null,
      neverMoreThanCents: Math.floor((4200 * 110) / 100),
    });
  });

  it("is over_budget when the shown figure can't cover the fees", () => {
    expect(listBuyCapsForPayer(1000, card, 10, 200)).toBe("over_budget");
  });
});

describe("pricePicksAt: each pick at a rate, and what a card buyer is charged for it", () => {
  // The seeded fees: margin 45¢, Zinc 100¢, card 2.9% + 30¢.
  const fees: FeeInputs = { marginCents: 45, zincFeeCents: 100, cardFeeBps: 290, cardFeeFixedCents: 30 };
  // $50.00, no shipping, saved at the flat 8% with Zinc's $1.00 fee in the total.
  const idea = { id: "i1", price_cents: 5000, est_shipping_cents: 0, goods_cents: 5400, est_total_cents: 5500 };

  it("AC-9b: New York with the buffer (954) is tax 477, goods 5477, total 5577, charge 5821", () => {
    expect(pricePicksAt([idea], 954, fees)).toEqual([{ ideaId: "i1", taxCents: 477, goodsCents: 5477, estTotalCents: 5577, chargeCents: 5821 }]);
  });

  it("charges on the re-priced goods: at 100 bps the charge is 5382", () => {
    expect(pricePicksAt([idea], 100, fees)[0].chargeCents).toBe(5382);
  });

  it("keeps shipping, the fee in the total, and each pick's order", () => {
    const shipped = { id: "i2", price_cents: 9000, est_shipping_cents: 599, goods_cents: 10319, est_total_cents: 10419 };
    expect(pricePicksAt([idea, shipped], 0, fees).map((p) => [p.ideaId, p.taxCents, p.goodsCents, p.estTotalCents])).toEqual([
      ["i1", 0, 5000, 5100],
      ["i2", 0, 9599, 9699],
    ]);
  });

  it("keeps the fee as the total less the saved goods, as approve_round checks it", () => {
    const odd = { id: "i3", price_cents: 5000, est_shipping_cents: 0, goods_cents: 5450, est_total_cents: 5600 };
    expect(pricePicksAt([odd], 1003, fees)[0]).toMatchObject({ taxCents: 502, goodsCents: 5502, estTotalCents: 5652 });
  });

  it("refuses an idea with no goods total saved, as ideaTotalCents does", () => {
    expect(() => pricePicksAt([{ ...idea, goods_cents: null }], 954, fees)).toThrow("The idea has no goods total saved.");
  });
});
