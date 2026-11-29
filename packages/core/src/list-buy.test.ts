import { describe, expect, it } from "vitest";
import { capOrders, listBuyCapCents, listBuyOccasions } from "./list-buy";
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

const birthday = { id: "bday", kind: "birthday", month: 12, day: 31 } as const;
const christmas = { id: "xmas", kind: "christmas" } as const;

describe("listBuyOccasions (AC-4)", () => {
  it("offers Jennifer's Dec 31 birthday for a 3-day gift on Nov 29, with the round's ship-by Dec 22", () => {
    expect(listBuyOccasions({ occasions: [birthday], existing: [], slowestDays: 3, today: "2026-11-29", s })).toEqual([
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
      existing: [{ occasionId: "bday", occasionYear: 2026, shipByDeadline: "2026-12-26" }],
      slowestDays: 3,
      today: "2026-11-29",
      s,
    });
    expect(o.roundShipBy).toBe("2026-12-26");
  });

  it("drops an occasion whose existing round's ship-by has come, though a new round's would pass", () => {
    expect(
      listBuyOccasions({
        occasions: [birthday],
        existing: [{ occasionId: "bday", occasionYear: 2026, shipByDeadline: "2026-11-29" }],
        slowestDays: 3,
        today: "2026-11-29",
        s,
      }),
    ).toEqual([]);
  });

  it("ignores an existing round from another year", () => {
    const [o] = listBuyOccasions({
      occasions: [birthday],
      existing: [{ occasionId: "bday", occasionYear: 2025, shipByDeadline: "2025-12-22" }],
      slowestDays: 3,
      today: "2026-11-29",
      s,
    });
    expect(o.roundShipBy).toBe("2026-12-22");
  });

  it("doesn't offer a 10-day gift for an occasion 11 days out", () => {
    const soon = { id: "soon", kind: "birthday", month: 12, day: 10 } as const;
    expect(listBuyOccasions({ occasions: [soon], existing: [], slowestDays: 10, today: "2026-11-29", s })).toEqual([]);
  });

  it("still offers Christmas for a 2-day gift on Dec 17, on the fast deadline Dec 22", () => {
    expect(listBuyOccasions({ occasions: [christmas], existing: [], slowestDays: 2, today: "2026-12-17", s })).toEqual([
      {
        occasionId: "xmas",
        occasionDate: "2026-12-25",
        occasionYear: 2026,
        roundShipBy: "2026-12-22",
        startDate: "2026-12-17",
      },
    ]);
  });

  it("drops Christmas for that gift on Dec 21", () => {
    expect(listBuyOccasions({ occasions: [christmas], existing: [], slowestDays: 2, today: "2026-12-21", s })).toEqual([]);
  });

  it("drops an occasion a new round can't reach even with the fastest shipping", () => {
    // The gift itself would make it (Dec 25 − 0 − 2 = Dec 23), but planRoundStart has no deadline left.
    expect(
      listBuyOccasions({ occasions: [christmas], existing: [], slowestDays: 0, today: "2026-12-22", s }),
    ).toEqual([]);
  });

  it("offers a March birthday with its February start date", () => {
    const march = { id: "march", kind: "birthday", month: 3, day: 31 } as const;
    expect(listBuyOccasions({ occasions: [march], existing: [], slowestDays: 3, today: "2026-11-29", s })).toEqual([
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
      slowestDays: 3,
      today: "2026-11-29",
      s,
    }).map((o) => o.occasionId);
    expect(ids).toEqual(["xmas", "bday", "march"]);
  });

  it("offers nothing with no occasions", () => {
    expect(listBuyOccasions({ occasions: [], existing: [], slowestDays: 3, today: "2026-11-29", s })).toEqual([]);
  });

  it("refuses a slowest delivery that isn't whole days", () => {
    expect(() => listBuyOccasions({ occasions: [birthday], existing: [], slowestDays: 1.5, today: "2026-11-29", s })).toThrow(
      RangeError,
    );
  });
});

describe("listBuyCapCents (AC-21)", () => {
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
