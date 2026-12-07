import { describe, expect, it } from "vitest";
import {
  appliedBudget,
  brandOnTitle,
  canAffordRank,
  ideaArrivesInTime,
  ideaRunWorstMs,
  listPassStartWindowMs,
  judgeCandidate,
  keepIdeas,
  matchHit,
  mentionsName,
  onDemandOccasion,
  pickOffer,
  redactNames,
  searchWithBrand,
  type JudgeContext,
  type ZincOffer,
} from "./ideas";
import { ideaRunNotice, IDEA_RUN_OFF } from "./paid-features";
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

const offer = (o: Partial<ZincOffer> = {}): ZincOffer => ({
  offerId: "o1",
  priceCents: 2000,
  shippingCents: 500,
  available: true,
  condition: "New",
  buyBox: false,
  firstParty: false,
  sellerName: null,
  handlingDaysMax: 1,
  deliveryDaysMin: 2,
  deliveryDaysMax: 4,
  ...o,
});

const ctx = (c: Partial<JudgeContext> = {}): JudgeContext => ({
  budgetCents: 3000,
  overBudgetPct: 20,
  taxRateBps: 800,
  occasionDate: "2026-12-25",
  orderDate: "2026-12-01",
  excluded: new Set(),
  maxTotalCents: null,
  // A flat $1.00 fee and no card fee, so a judged charge is the goods plus 100.
  cardFees: { marginCents: 100, zincFeeCents: 0, cardFeeBps: 0, cardFeeFixedCents: 0 },
  ...c,
});

describe("matchHit", () => {
  const hits = [
    { productId: "a", title: "Acme Rod", priceCents: 1 },
    { productId: "b", title: "Zeta Reel", priceCents: 2 },
  ];
  it("picks the first hit whose title contains the brand, ignoring case", () => {
    expect(matchHit(hits, "zeta")?.productId).toBe("b");
  });
  it("returns null when no brand matches", () => {
    expect(matchHit(hits, "nope")).toBeNull();
  });
  it("takes the first hit when there's no brand", () => {
    expect(matchHit(hits, null)?.productId).toBe("a");
    expect(matchHit([], null)).toBeNull();
  });

  const one = (title: string) => [{ productId: "x", title, priceCents: 1 }];
  const matches = (brand: string, title: string) => matchHit(one(title), brand) !== null;

  it.each([
    ["case and punctuation", "OXO", "Oxo Good Grips, Salad Spinner"],
    ["extra whitespace", "Le  Creuset", "Le Creuset Signature Dutch Oven"],
    ["a trademark sign in the title", "Owala", "Owala™ FreeSip Water Bottle"],
    ["a registered sign in the brand", "LEGO®", "LEGO Icons Bonsai Tree"],
    ["a copyright sign", "Crayola©", "Crayola Inspiration Art Case"],
    ["& in the brand, and in the title", "Ben & Jerry's", "Ben and Jerry's Ice Cream Maker"],
    ["and in the brand, & in the title", "Barnes and Noble", "Barnes & Noble Tote"],
    ["diacritics", "Nestlé", "Nestle Toll House Cookie Kit"],
    ["diacritics in the title", "Hario", "Hariö V60 Dripper"],
    ["a corporate suffix", "Yeti Inc.", "YETI Rambler 20 oz Tumbler"],
    ["Co", "The Honest Co.", "The Honest Company Baby Wipes"],
    ["LLC", "Anker LLC", "Anker PowerCore 10000"],
    ["Ltd", "Dyson Ltd", "Dyson V8 Cordless Vacuum"],
    ["a leading The", "The North Face", "North Face Women's Fleece"],
    ["a possessive in the brand", "Kiehl's", "Kiehls Ultra Facial Cream"],
    ["a possessive in the title", "Levi", "Levi's 501 Original Jeans"],
    ["a curly apostrophe", "Burt’s Bees", "Burt's Bees Lip Balm"],
    ["a brand written as one word", "Le Creuset", "LeCreuset Stoneware Mug"],
    ["a hyphenated title", "Le Creuset", "Le-Creuset Skillet"],
    ["a & Co. suffix", "Levi Strauss & Co.", "Levi Strauss 501 Original Jeans"],
    ["a plural title", "Croc", "Crocs Classic Clog"],
    ["a brand after other words", "Lodge", "Cast Iron Skillet by Lodge, 10 inch"],
  ])("matches despite %s", (_, brand, title) => {
    expect(matches(brand, title)).toBe(true);
  });

  it.each([
    ["a different brand", "Le Creuset", "Lodge Enameled Dutch Oven"],
    ["a knock-off named like the brand", "Yeti", "Yetty Tumbler 20 oz"],
    ["the brand inside another word", "Apple", "Pineapple Corer and Slicer"],
    ["the brand across two words", "Oxo", "Box Organizer for Closets"],
    ["only part of a multi-word brand", "Le Creuset", "Creuset Style Dutch Oven"],
    ["the words of the brand apart", "North Face", "Face Mask for the North Pole"],
    // A one-word brand split into ordinary words is how look-alikes are often listed.
    ["a one-word brand split in two", "GreenPan", "CAROTE Nonstick Green Pan 10 inch"],
    ["another one-word brand split in two", "PopSockets", "Phone Grip Pop Sockets for iPhone"],
    ["a short brand spelled out in letters", "HP", "H P Style Laptop Sleeve"],
    // Dropping "The" or a suffix must not leave one ordinary word to match anything.
    ["a The-brand reduced to a common word", "The Ordinary", "Not Your Ordinary Mug"],
    ["a The-and-Co brand reduced to a common word", "The Honest Co.", "Honest Abe Lincoln Poster"],
  ])("rejects %s", (_, brand, title) => {
    expect(matches(brand, title)).toBe(false);
  });

  it("treats a brand that is only a suffix or symbols as no brand", () => {
    expect(matchHit(hits, "Inc.")?.productId).toBe("a");
    expect(matchHit(hits, " ™ ")?.productId).toBe("a");
  });
});

describe("matchHit: accessories and look-alikes", () => {
  const one = (title: string) => [{ productId: "x", title, priceCents: 1 }];
  const matches = (brand: string, title: string) => matchHit(one(title), brand) !== null;

  it.each([
    ["after for", "YETI", "Straw Lid Replacement for YETI Rambler 20 oz"],
    ["after fits", "YETI", "Magnetic Slider Lid Fits YETI Rambler Tumbler"],
    ["after fit", "Owala", "Silicone Boot Sleeve Fit Owala FreeSip 24oz"],
    ["after fits most", "YETI", "Handle Fits Most YETI Ramblers"],
    ["after compatible with", "Stanley", "Straw Covers Compatible with Stanley Quencher 40 oz"],
    ["after compatible with the", "Apple", "Charging Stand Compatible with the Apple Watch"],
    ["after works with", "Nespresso", "Reusable Pods Works with Nespresso Vertuo"],
    ["after alternative to", "Lululemon", "Belt Bag Alternative to Lululemon Everywhere"],
    ["after inspired by", "Le Creuset", "Enameled Dutch Oven Inspired by Le Creuset"],
    ["a dupe", "Stanley", "Stanley Cup Dupe 40 oz Tumbler with Handle"],
    ["dupes", "Lululemon", "Lululemon Dupes Align Leggings for Women"],
    ["a replacement that doesn't lead with the brand", "Brita", "Water Filter Replacement Brita Standard Pitchers"],
    // Accessory titles repeat the brand for search: one mention after a strong phrase is enough.
    ["after compatible with, though named first too", "Apple", "Apple Watch Band Compatible with Apple Watch Series 9"],
    ["after compatible with, named twice", "Stanley", "Stanley Cup Accessories Straw Cover Compatible with Stanley"],
    ["after for use with", "YETI", "Lid for use with YETI Rambler"],
    ["after compatible without with", "Stanley", "Straw Cover Compatible Stanley Quencher"],
    ["followed by compatible", "LEGO", "LEGO Compatible Building Bricks 1000 Pieces"],
    ["followed by style", "Stanley", "Stanley Style Tumbler 40 oz with Handle"],
    ["after similar to", "Owala", "Water Bottle Similar to Owala FreeSip"],
    ["after not affiliated with", "YETI", "Tumbler Lid, Not Affiliated with YETI"],
  ])("rejects the brand only %s", (_, brand, title) => {
    expect(matches(brand, title)).toBe(false);
  });

  it.each([
    ["the brand's own product with for later", "YETI", "YETI Rambler 20 oz Tumbler for Hot and Cold Drinks"],
    ["a gift-for title naming the brand first", "LEGO", "LEGO Icons Bonsai Tree, Gift for Adults"],
    ["the brand first with a replacement part included", "Le Creuset", "Le Creuset Dutch Oven, Replacement Knob Included"],
    ["the maker's own replacement part", "Brita", "Brita Standard Replacement Water Filters, 6 Count"],
    ["the brand named before an accessory phrase", "Apple", "Apple AirTag 4 Pack, Compatible with iPhone"],
    ["the brand both before and after for", "OtterBox", "OtterBox Defender Case for iPhone 15, Made by OtterBox"],
    ["an official replacement part", "Brita", "Official Brita Replacement Filters"],
    ["a dated replacement part", "Brita", "2024 Brita Replacement Filters 6pk"],
    ["a genuine replacement part", "Oral-B", "Genuine Oral-B Replacement Brush Heads"],
    ["a replacement part from a The-brand", "The North Face", "The North Face Replacement Hood"],
  ])("keeps %s", (_, brand, title) => {
    expect(matches(brand, title)).toBe(true);
  });

  it("skips a look-alike for the real product further down", () => {
    const hits = [
      { productId: "lid", title: "Replacement Lid for YETI Rambler", priceCents: 1 },
      { productId: "cup", title: "YETI Rambler 20 oz Tumbler", priceCents: 1 },
    ];
    expect(matchHit(hits, "YETI")?.productId).toBe("cup");
  });

  it("brandOnTitle tells a missing brand from a look-alike, for the drop log's counts", () => {
    expect(brandOnTitle("YETI Rambler", "YETI")).toBe("named");
    expect(brandOnTitle("Lodge Skillet", "YETI")).toBe("absent");
    expect(brandOnTitle("Lid for YETI Rambler", "YETI")).toBe("look_alike");
    expect(brandOnTitle("Anything", null)).toBe("named");
  });

  it("reads a word that is also an object property name, like constructor, as a plain word", () => {
    expect(brandOnTitle("Bridge Constructor LEGO Set", "LEGO")).toBe("named");
    expect(brandOnTitle("Kids Constructor toString LEGO", "LEGO")).toBe("named");
  });
});

describe("searchWithBrand", () => {
  it("keeps a search that already names the brand", () => {
    expect(searchWithBrand("oxo good grips salad spinner", "OXO")).toBe("oxo good grips salad spinner");
    expect(searchWithBrand("LeCreuset dutch oven", "Le Creuset")).toBe("LeCreuset dutch oven");
  });
  it("puts the brand first when the search leaves it out", () => {
    expect(searchWithBrand("signature dutch oven 5.5 qt", "Le Creuset")).toBe("Le Creuset signature dutch oven 5.5 qt");
  });
  it("puts the brand in without its trademark signs", () => {
    expect(searchWithBrand("bonsai tree", "LEGO®")).toBe("LEGO bonsai tree");
  });
  it("leaves the search alone with no brand", () => {
    expect(searchWithBrand("fly fishing vise", null)).toBe("fly fishing vise");
    expect(searchWithBrand("fly fishing vise", "Inc.")).toBe("fly fishing vise");
  });
});

describe("pickOffer", () => {
  it("never picks used or refurbished, even when cheaper", () => {
    const picked = pickOffer([
      offer({ offerId: "used", condition: "Used", priceCents: 1 }),
      offer({ offerId: "ref", condition: "Refurbished", priceCents: 1 }),
      offer({ offerId: "new", priceCents: 9000 }),
    ]);
    expect(picked?.offerId).toBe("new");
    expect(pickOffer([offer({ condition: "Used" })])).toBeNull();
  });
  it("prefers buy box, then first party, then fastest delivery", () => {
    expect(pickOffer([offer({ offerId: "x", firstParty: true }), offer({ offerId: "bb", buyBox: true })])?.offerId).toBe("bb");
    expect(pickOffer([offer({ offerId: "x", deliveryDaysMax: 1 }), offer({ offerId: "fp", firstParty: true })])?.offerId).toBe("fp");
    expect(pickOffer([offer({ offerId: "slow", deliveryDaysMax: 9 }), offer({ offerId: "fast", deliveryDaysMax: 2 })])?.offerId).toBe("fast");
  });
  it("skips unavailable offers", () => {
    expect(pickOffer([offer({ available: false, buyBox: true })])).toBeNull();
  });
});

describe("judgeCandidate", () => {
  const cand = (o: Partial<ZincOffer> = {}) => ({ productId: "p1", offer: offer(o) });
  it("totals with the flat tax", () => {
    const r = judgeCandidate(cand(), ctx({ budgetCents: 5000 }), s);
    // The total kept is the goods: 2000 + 500 shipping + 160 tax.
    expect(r).toEqual({ keep: true, totalCents: 2660, fit: "within", arriveBy: "2026-12-06" });
  });
  it("totals at the address's rate in basis points", () => {
    // $50.00 at 920 (a state rate with its buffer): tax 460.
    const r = judgeCandidate(cand({ priceCents: 5000, shippingCents: 0 }), ctx({ taxRateBps: 920, budgetCents: null }), s);
    expect(r).toMatchObject({ keep: true, totalCents: 5000 + 460 });
    // Halves round up, as the database does: 5000 at 957 is 478.5, so 479.
    expect(judgeCandidate(cand({ priceCents: 5000, shippingCents: 0 }), ctx({ taxRateBps: 957, budgetCents: null }), s)).toMatchObject({ totalCents: 5479 });
  });
  it("drops a late arrival", () => {
    const r = judgeCandidate(cand(), ctx({ orderDate: "2026-12-22" }), s);
    expect(r).toEqual({ keep: false, reason: "late" });
  });
  it("skips the arrival check without an occasion date", () => {
    const r = judgeCandidate(cand(), ctx({ occasionDate: null, orderDate: "2026-12-22" }), s);
    expect(r).toMatchObject({ keep: true, arriveBy: null });
  });
  it("marks over budget, and drops past the limit", () => {
    expect(judgeCandidate(cand(), ctx({ budgetCents: 2500 }), s)).toMatchObject({ keep: true, fit: "over" });
    expect(judgeCandidate(cand(), ctx({ budgetCents: 2000 }), s)).toEqual({ keep: false, reason: "over_limit" });
  });
  it("never says over budget with no budget", () => {
    expect(judgeCandidate(cand(), ctx({ budgetCents: null }), s)).toMatchObject({ keep: true, fit: "within" });
  });
  it("judges the budget on the whole charge, GiftsAF fee included, and keeps the goods total", () => {
    // Goods 2000 + 500 + 160 = 2660; charged 2977 with these fees; 2760 with the flat $1.00.
    const cardFees = { marginCents: 100, zincFeeCents: 100, cardFeeBps: 290, cardFeeFixedCents: 30 };
    expect(judgeCandidate(cand(), ctx({ budgetCents: 2800 }), s)).toMatchObject({ keep: true, fit: "within", totalCents: 2660 });
    expect(judgeCandidate(cand(), ctx({ budgetCents: 2800, cardFees }), s)).toMatchObject({ keep: true, fit: "over", totalCents: 2660 });
    // Limit 2880 at 20% over 2400: the flat-fee charge is over, the card charge past it.
    expect(judgeCandidate(cand(), ctx({ budgetCents: 2400 }), s)).toMatchObject({ keep: true, fit: "over" });
    expect(judgeCandidate(cand(), ctx({ budgetCents: 2400, cardFees }), s)).toEqual({ keep: false, reason: "over_limit" });
  });
  it("drops excluded products as given_or_rejected", () => {
    expect(judgeCandidate(cand(), ctx({ excluded: new Set(["p1"]) }), s)).toEqual({ keep: false, reason: "given_or_rejected" });
  });
  it("judgeCandidate drops a total at or above maxTotalCents", () => {
    // 2000 + 500 shipping + 160 tax = 2660.
    expect(judgeCandidate(cand(), ctx({ maxTotalCents: 2660 }), s)).toEqual({ keep: false, reason: "over_limit" });
    expect(judgeCandidate(cand(), ctx({ maxTotalCents: 2661 }), s)).toMatchObject({ keep: true, totalCents: 2660 });
    expect(judgeCandidate(cand(), ctx({ maxTotalCents: null }), s)).toMatchObject({ keep: true });
  });
  it("drops an unavailable offer", () => {
    expect(judgeCandidate(cand({ available: false }), ctx(), s)).toEqual({ keep: false, reason: "unavailable" });
  });
});

describe("keepIdeas", () => {
  it("keeps up to keepMax within budget, plus the first over budget", () => {
    const ranked = [
      { id: 1, fit: "within" as const },
      { id: 2, fit: "over" as const },
      { id: 3, fit: "within" as const },
      { id: 4, fit: "within" as const },
      { id: 5, fit: "over" as const },
    ];
    expect(keepIdeas(ranked, 2).map((r) => r.id)).toEqual([1, 2, 3]);
  });
});

describe("redactNames", () => {
  it("replaces whole words only, in any case", () => {
    expect(redactNames("Bob loves fishing", ["bob"])).toBe("them loves fishing");
    expect(redactNames("Al is always here", ["Al"])).toBe("them is always here");
  });
  it("ignores names under 2 letters", () => {
    expect(redactNames("A big day", ["A"])).toBe("A big day");
  });
});

describe("mentionsName", () => {
  it("finds a whole-word name", () => {
    expect(mentionsName("Gift for BOB", ["Bob"])).toBe(true);
    expect(mentionsName("bobcat", ["Bob"])).toBe(false);
  });
});

describe("appliedBudget", () => {
  it("is own, else base, else default, else null", () => {
    expect(appliedBudget(1, 2, 3)).toBe(1);
    expect(appliedBudget(null, 2, 3)).toBe(2);
    expect(appliedBudget(null, null, 3)).toBe(3);
    expect(appliedBudget(null, null, null)).toBeNull();
  });
});

describe("onDemandOccasion", () => {
  it("picks the next occasion an order today can reach, else null", () => {
    const occ = [
      { date: "2026-12-30", ownBudgetCents: 5 },
      { date: "2026-11-18", ownBudgetCents: null },
      { date: "2026-12-10", ownBudgetCents: 7 },
    ];
    expect(onDemandOccasion(occ, "2026-11-17", s)).toEqual({ date: "2026-12-10", ownBudgetCents: 7 });
    expect(onDemandOccasion([{ date: "2026-11-18", ownBudgetCents: null }], "2026-11-17", s)).toBeNull();
    expect(onDemandOccasion([], "2026-11-17", s)).toBeNull();
  });
});

describe("idea run cost", () => {
  it("ideaRunWorstMs counts the list pass", () => {
    // Brainstorm and resolve: 2*ai + 3*zinc (Amazon's search, Walmart's, then offers, T124). List pass: its start window (10 lookups at 10 a
    // second, plus two Zinc timeouts for the capped pass's batches, T105), then two Zinc timeouts
    // for the last gift, since a details lookup Zinc rejects is followed by the store check.
    // Photos: one more Zinc timeout.
    expect(ideaRunWorstMs(60000, 15000, 10, 10)).toBe(165000 + 1000 + 2 * 15000 + 2 * 15000 + 15000);
    // A fractional rate rounds the list pass up to a whole millisecond.
    expect(ideaRunWorstMs(60000, 15000, 10, 3)).toBe(165000 + 3334 + 2 * 15000 + 2 * 15000 + 15000);
  });
  it("listPassStartWindowMs: the lookups at the full rate plus two Zinc timeouts", () => {
    expect(listPassStartWindowMs(15000, 10, 10)).toBe(31000);
    expect(listPassStartWindowMs(15000, 10, 3)).toBe(33334);
  });
  it("canAffordRank", () => {
    expect(canAffordRank(90, 15, 100)).toBe(false);
    expect(canAffordRank(80, 15, 100)).toBe(true);
  });
  it("ideaRunNotice and IDEA_RUN_OFF wording", () => {
    expect(ideaRunNotice(40, 100)).toBe(
      "Suggesting ideas uses AI and live product lookups, which cost real money: usually about 40¢, at most $1.",
    );
    expect(IDEA_RUN_OFF).toBe("Gift ideas aren't available on your account yet.");
  });
});

describe("ideaArrivesInTime", () => {
  const at = (handlingDaysMax: number | null, deliveryDaysMax: number | null, orderDate = "2026-12-17") =>
    ideaArrivesInTime({ occasionDate: "2026-12-25", orderDate, handlingDaysMax, deliveryDaysMax }, s);

  it("counts handling plus delivery, with the safety buffer to spare", () => {
    expect(at(2, 4)).toBe(true); // arrives Dec 23
    expect(at(3, 4)).toBe(false); // Dec 24
  });

  it("treats a missing handling time as none", () => {
    expect(at(null, 6)).toBe(true);
  });

  it("assumes planning_delivery_days and no handling when the delivery range is missing", () => {
    expect(at(5, null, "2026-12-16")).toBe(true); // 7 days: Dec 23
    expect(at(5, null)).toBe(false); // Dec 24
  });
});
