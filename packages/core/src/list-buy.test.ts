import { describe, expect, it } from "vitest";
import { capOrders, listBuyCapCents, listBuyOccasions } from "./list-buy";
import { chargeCents, goodsCapCents } from "./card-fees";
import type { ScheduleSettings } from "./schedule";

const s: ScheduleSettings = {
  planningDeliveryDays: 7,
  safetyBufferDays: 2,
  roundLeadDays: 28,
  reminder1AfterHeadsUpDays: 5,
  reminder2BeforeDeadlineDays: 7,
  finalNoticeBeforeDeadlineDays: 2,
  fastestDaysToArrive: 1,
  holdReminderDays: 7,
  holdFinalDays: 2,
};

const d = (deliveryDaysMax: number, handlingDaysMax = 0) => ({ handlingDaysMax, deliveryDaysMax });
const birthday = { id: "bday", kind: "birthday", month: 12, day: 31 } as const;
const christmas = { id: "xmas", kind: "christmas" } as const;

describe("listBuyOccasions (AC-4)", () => {
  it("offers Jennifer's Dec 31 birthday for a 3-day gift on Nov 29, with the round's ship-by Dec 22", () => {
    expect(listBuyOccasions({ occasions: [birthday], existing: [], delivery: d(3), today: "2026-11-29", s })).toEqual([
      {
        occasionId: "bday",
        occasionDate: "2026-12-31",
        occasionYear: 2026,
        roundShipBy: "2026-12-22",
        startDate: "2026-11-29",
      },
    ]);
  });

  it("uses an existing round's ship-by for that occasion and year", () => {
    const [o] = listBuyOccasions({
      occasions: [birthday],
      existing: [{ occasionId: "bday", occasionYear: 2026, occasionDate: "2026-12-31", shipByDeadline: "2026-12-26", status: "ordered", closedAt: null }],
      delivery: d(3),
      today: "2026-11-29",
      s,
    });
    expect(o.roundShipBy).toBe("2026-12-26");
  });

  it("drops an occasion whose existing round's ship-by has come, though a new round's would pass", () => {
    expect(
      listBuyOccasions({
        occasions: [birthday],
        existing: [{ occasionId: "bday", occasionYear: 2026, occasionDate: "2026-12-31", shipByDeadline: "2026-11-29", status: "awaiting_approval", closedAt: null }],
        delivery: d(3),
        today: "2026-11-29",
        s,
      }),
    ).toEqual([]);
  });

  it("ignores an existing round from another year", () => {
    const [o] = listBuyOccasions({
      occasions: [birthday],
      existing: [{ occasionId: "bday", occasionYear: 2025, occasionDate: "2025-12-31", shipByDeadline: "2025-12-22", status: "delivered", closedAt: "2025-12-30T00:00:00Z" }],
      delivery: d(3),
      today: "2026-11-29",
      s,
    });
    expect(o.roundShipBy).toBe("2026-12-22");
  });

  it("doesn't offer a 10-day gift for an occasion 11 days out", () => {
    const soon = { id: "soon", kind: "birthday", month: 12, day: 10 } as const;
    expect(listBuyOccasions({ occasions: [soon], existing: [], delivery: d(10), today: "2026-11-29", s })).toEqual([]);
  });

  it("still offers Christmas for a 2-day gift on Dec 17, on the fast deadline Dec 22", () => {
    expect(listBuyOccasions({ occasions: [christmas], existing: [], delivery: d(2), today: "2026-12-17", s })).toEqual([
      {
        occasionId: "xmas",
        occasionDate: "2026-12-25",
        occasionYear: 2026,
        roundShipBy: "2026-12-22",
        startDate: "2026-12-17",
      },
    ]);
  });

  it("still offers that gift on Dec 21, as placing would place it: it arrives Dec 23, the buffer exactly", () => {
    const [o] = listBuyOccasions({ occasions: [christmas], existing: [], delivery: d(2), today: "2026-12-21", s });
    expect(o.roundShipBy).toBe("2026-12-22");
  });

  it("drops Christmas for that gift on Dec 22", () => {
    expect(listBuyOccasions({ occasions: [christmas], existing: [], delivery: d(2), today: "2026-12-22", s })).toEqual([]);
  });

  it("counts handling days as well as delivery days", () => {
    // Ordered Dec 17: 2 handling + 4 delivery arrives Dec 23, in time; 3 + 4 arrives Dec 24, too late.
    expect(listBuyOccasions({ occasions: [christmas], existing: [], delivery: d(4, 2), today: "2026-12-17", s })).toHaveLength(1);
    expect(listBuyOccasions({ occasions: [christmas], existing: [], delivery: d(4, 3), today: "2026-12-17", s })).toEqual([]);
  });

  it("assumes planning_delivery_days and no handling when the quote has no delivery range, as placing does", () => {
    const none = { handlingDaysMax: 5, deliveryDaysMax: null };
    // 7 planning days: ordered Dec 14 arrives Dec 21, in time for Dec 25 with the 2-day buffer.
    expect(listBuyOccasions({ occasions: [christmas], existing: [], delivery: none, today: "2026-12-14", s })).toHaveLength(1);
    // Ordered Dec 17 it would arrive Dec 24.
    expect(listBuyOccasions({ occasions: [christmas], existing: [], delivery: none, today: "2026-12-17", s })).toEqual([]);
  });

  it("drops a skipped birthday round, so Christmas becomes the default", () => {
    const offered = listBuyOccasions({
      occasions: [birthday, christmas],
      existing: [{ occasionId: "bday", occasionYear: 2026, occasionDate: "2026-12-31", shipByDeadline: "2026-12-22", status: "skipped", closedAt: null }],
      delivery: d(3),
      today: "2026-12-01",
      s,
    });
    expect(offered.map((o) => o.occasionId)).toEqual(["xmas"]);
  });

  it("drops a delivered birthday round, so the next occasion becomes the default", () => {
    const march = { id: "march", kind: "birthday", month: 3, day: 31 } as const;
    const offered = listBuyOccasions({
      occasions: [march, birthday],
      existing: [{ occasionId: "bday", occasionYear: 2026, occasionDate: "2026-12-31", shipByDeadline: "2026-12-22", status: "delivered", closedAt: null }],
      delivery: d(3),
      today: "2026-11-29",
      s,
    });
    expect(offered[0].occasionId).toBe("march");
    expect(offered.map((o) => o.occasionId)).toEqual(["march"]);
  });

  it("drops a complete round, and a closed one whatever its status", () => {
    const offered = (status: string, closedAt: string | null) =>
      listBuyOccasions({
        occasions: [birthday],
        existing: [{ occasionId: "bday", occasionYear: 2026, occasionDate: "2026-12-31", shipByDeadline: "2026-12-22", status, closedAt }],
        delivery: d(3),
        today: "2026-11-29",
        s,
      });
    expect(offered("complete", null)).toEqual([]);
    expect(offered("ordered", "2026-11-28T12:00:00Z")).toEqual([]);
  });

  it("keeps a round that's only busy for now (generating, or ordered with a gift on its way)", () => {
    for (const status of ["generating", "ordered", "needs_attention", "scheduled"]) {
      const offered = listBuyOccasions({
        occasions: [birthday],
        existing: [{ occasionId: "bday", occasionYear: 2026, occasionDate: "2026-12-31", shipByDeadline: "2026-12-22", status, closedAt: null }],
        delivery: d(3),
        today: "2026-11-29",
        s,
      });
      expect(offered.map((o) => o.occasionId)).toEqual(["bday"]);
    }
  });

  it("drops an occasion a new round can't reach even with the fastest shipping", () => {
    // The gift itself would make it (Dec 22 + 0 = Dec 22, before Dec 23), but planRoundStart has no deadline left.
    expect(
      listBuyOccasions({ occasions: [christmas], existing: [], delivery: d(0), today: "2026-12-22", s }),
    ).toEqual([]);
  });

  it("offers a March birthday with its February start date", () => {
    const march = { id: "march", kind: "birthday", month: 3, day: 31 } as const;
    expect(listBuyOccasions({ occasions: [march], existing: [], delivery: d(3), today: "2026-11-29", s })).toEqual([
      {
        occasionId: "march",
        occasionDate: "2027-03-31",
        occasionYear: 2027,
        roundShipBy: "2027-03-22",
        startDate: "2027-02-22",
      },
    ]);
  });

  it("lists the offered occasions nearest first", () => {
    const march = { id: "march", kind: "birthday", month: 3, day: 31 } as const;
    const ids = listBuyOccasions({
      occasions: [march, birthday, christmas],
      existing: [],
      delivery: d(3),
      today: "2026-11-29",
      s,
    }).map((o) => o.occasionId);
    expect(ids).toEqual(["xmas", "bday", "march"]);
  });

  it("offers nothing with no occasions", () => {
    expect(listBuyOccasions({ occasions: [], existing: [], delivery: d(3), today: "2026-11-29", s })).toEqual([]);
  });

  it("refuses delivery days that aren't whole days", () => {
    expect(() => listBuyOccasions({ occasions: [birthday], existing: [], delivery: d(1.5), today: "2026-11-29", s })).toThrow(
      RangeError,
    );
  });

  it("uses an existing round's own occasion date when the occasion has moved since", () => {
    // The birthday now says Dec 31, but the round with a gift kept Dec 20 (rounds with a gift keep their date).
    const moved = (deliveryDays: number) =>
      listBuyOccasions({
        occasions: [birthday],
        existing: [{ occasionId: "bday", occasionYear: 2026, occasionDate: "2026-12-20", shipByDeadline: "2026-12-11", status: "ordered", closedAt: null }],
        delivery: d(deliveryDays),
        today: "2026-12-01",
        s,
      });
    // Ordered Dec 1: 17 days arrives Dec 18, the buffer exactly before Dec 20.
    expect(moved(17)).toEqual([
      { occasionId: "bday", occasionDate: "2026-12-20", occasionYear: 2026, roundShipBy: "2026-12-11", startDate: "2026-12-01" },
    ]);
    // 18 days would reach Dec 31 in time, but not the round's Dec 20.
    expect(moved(18)).toEqual([]);
  });

  it("never matches a round with no occasion year", () => {
    const offered = listBuyOccasions({
      occasions: [birthday],
      existing: [{ occasionId: "bday", occasionYear: null, occasionDate: "2026-12-31", shipByDeadline: "2026-12-22", status: "delivered", closedAt: null }],
      delivery: d(3),
      today: "2026-11-29",
      s,
    });
    expect(offered.map((o) => o.roundShipBy)).toEqual(["2026-12-22"]);
  });

  it("puts a Feb 29 birthday on Feb 28 in a year that isn't a leap year", () => {
    const leap = { id: "leap", kind: "birthday", month: 2, day: 29 } as const;
    const [o] = listBuyOccasions({ occasions: [leap], existing: [], delivery: d(3), today: "2026-11-29", s });
    expect(o).toMatchObject({ occasionDate: "2027-02-28", occasionYear: 2027 });
  });

  it("gives a January birthday seen in November next year's occasion year, past last January's round", () => {
    const jan = { id: "jan", kind: "birthday", month: 1, day: 10 } as const;
    const [o] = listBuyOccasions({
      occasions: [jan],
      existing: [{ occasionId: "jan", occasionYear: 2026, occasionDate: "2026-01-10", shipByDeadline: "2026-01-01", status: "delivered", closedAt: null }],
      delivery: d(3),
      today: "2026-11-29",
      s,
    });
    expect(o).toMatchObject({ occasionDate: "2027-01-10", occasionYear: 2027, roundShipBy: "2027-01-01" });
  });

  it("orders two occasions on the same day by id", () => {
    const xmasBirthday = { id: "b-birthday", kind: "birthday", month: 12, day: 25 } as const;
    const byId = (occasions: (typeof xmasBirthday | typeof christmas)[]) =>
      listBuyOccasions({ occasions, existing: [], delivery: d(3), today: "2026-11-29", s }).map((o) => o.occasionId);
    expect(byId([xmasBirthday, christmas])).toEqual(["b-birthday", "xmas"]);
    expect(byId([christmas, xmasBirthday])).toEqual(["b-birthday", "xmas"]);
  });
});

describe("listBuyCapCents (AC-21)", () => {
  it("keeps a card order's charge within the shown M once the cap binds and goes through goodsCapCents", () => {
    const fees = { marginCents: 100, zincFeeCents: 100, cardFeeBps: 290, cardFeeFixedCents: 30 };
    const shown = 1364;
    // The re-quoted charge (fee 0) plus the margin would allow 1430; the shown M binds.
    const capCharge = listBuyCapCents({ totalCents: 1300, feeCents: 0, marginPct: 10, shownCapCents: shown });
    expect(capCharge).toBe(shown);
    const goods = goodsCapCents(capCharge, fees);
    expect(chargeCents(goods, fees)).toBeLessThanOrEqual(shown);
  });

  it("caps a 1240¢ charge at 10% to the 1364¢ shown", () => {
    expect(listBuyCapCents({ totalCents: 1240, feeCents: 0, marginPct: 10, shownCapCents: 1364 })).toBe(1364);
  });

  it("keeps a 1300¢ re-quote at the 1364¢ shown, not 1430", () => {
    expect(listBuyCapCents({ totalCents: 1300, feeCents: 0, marginPct: 10, shownCapCents: 1364 })).toBe(1364);
  });

  it("takes the lower re-quote cap when it's under the one shown", () => {
    expect(listBuyCapCents({ totalCents: 1100, feeCents: 0, marginPct: 10, shownCapCents: 1364 })).toBe(1210);
  });

  it("rounds down and takes off a wallet order's fee", () => {
    // floor(1245 × 1.1) = 1369, less the 100¢ fee.
    expect(listBuyCapCents({ totalCents: 1245, feeCents: 100, marginPct: 10, shownCapCents: 5000 })).toBe(1269);
  });

  it("throws when there's no room left", () => {
    expect(() => listBuyCapCents({ totalCents: 100, feeCents: 110, marginPct: 10, shownCapCents: 5000 })).toThrow(RangeError);
    expect(() => listBuyCapCents({ totalCents: 1240, feeCents: 0, marginPct: 10, shownCapCents: 0 })).toThrow(RangeError);
  });

  it("refuses money that isn't whole cents, or a negative margin", () => {
    expect(() => listBuyCapCents({ totalCents: 12.5, feeCents: 0, marginPct: 10, shownCapCents: 1364 })).toThrow(RangeError);
    expect(() => listBuyCapCents({ totalCents: 1240, feeCents: 0, marginPct: -1, shownCapCents: 1364 })).toThrow(RangeError);
  });
});

describe("capOrders (AC-21)", () => {
  const listA = { id: "a", list_buy: true };
  const listB = { id: "b", list_buy: true };
  const roundC = { id: "c", list_buy: false };
  const roundD = { id: "d", list_buy: false };
  const all = [listA, listB, roundC, roundD];

  it("gives a list order no other orders to count", () => {
    expect(capOrders(listA, all)).toEqual([]);
    expect(capOrders(listB, all)).toEqual([]);
  });

  it("gives a round order the round's other round orders, never a list one", () => {
    expect(capOrders(roundC, all)).toEqual([roundD]);
    expect(capOrders(roundD, all)).toEqual([roundC]);
  });
});
