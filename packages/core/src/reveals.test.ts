import { describe, expect, it } from "vitest";
import { dueGroupReveal, dueValentineReveal, occasionWords, type RevealFacts } from "./reveals";

const rules = { delayDays: 7, joinDays: 60, catchUpDays: 14 };

function facts(over: Partial<RevealFacts>): RevealFacts {
  return { today: "2027-01-01", lastCutoff: "2026-11-01", since: "2026-12-01", birthday: null, anniversaries: [], ...over };
}

describe("dueGroupReveal", () => {
  it("AC-1: reveals Christmas a week after", () => {
    expect(dueGroupReveal(facts({}), rules)).toEqual({
      first: "2026-12-25",
      cutoff: "2026-12-25",
      occasions: ["christmas"],
      late: false,
      holdValentineClaimsFrom: null,
    });
  });

  it("AC-2: nothing the day before", () => {
    expect(dueGroupReveal(facts({ today: "2026-12-31" }), rules)).toBeNull();
  });

  it("AC-3: Christmas waits for a birthday within 60 days", () => {
    const birthday = { month: 1, day: 14 };
    expect(dueGroupReveal(facts({ birthday }), rules)).toBeNull();
    expect(dueGroupReveal(facts({ birthday, today: "2027-01-21" }), rules)).toMatchObject({
      cutoff: "2027-01-14",
      occasions: ["christmas", "birthday"],
    });
  });

  it("AC-4: a birthday waits for Christmas", () => {
    const birthday = { month: 12, day: 1 };
    expect(dueGroupReveal(facts({ birthday, today: "2026-12-08" }), rules)).toBeNull();
    expect(dueGroupReveal(facts({ birthday }), rules)).toMatchObject({
      first: "2026-12-01",
      cutoff: "2026-12-25",
      occasions: ["birthday", "christmas"],
    });
  });

  it("AC-4b: an anniversary and a birthday chain into Christmas", () => {
    const f = { lastCutoff: "2026-10-01", birthday: { month: 12, day: 10 }, anniversaries: [{ month: 11, day: 20 }] };
    expect(dueGroupReveal(facts({ ...f, today: "2026-11-27" }), rules)).toBeNull();
    expect(dueGroupReveal(facts({ ...f, today: "2026-12-17" }), rules)).toBeNull();
    expect(dueGroupReveal(facts(f), rules)).toMatchObject({
      cutoff: "2026-12-25",
      occasions: ["anniversary", "birthday", "christmas"],
    });
  });

  it("AC-16: late after the catch-up days", () => {
    expect(dueGroupReveal(facts({ today: "2027-01-15" }), rules)?.late).toBe(false);
    expect(dueGroupReveal(facts({ today: "2027-01-16" }), rules)?.late).toBe(true);
  });

  it("still finds a group after the birthday moved earlier between runs", () => {
    expect(dueGroupReveal(facts({ birthday: { month: 1, day: 10 }, today: "2027-01-25" }), rules)).toMatchObject({
      cutoff: "2027-01-10",
    });
  });

  it("puts a Feb 29 birthday on Feb 28 in other years", () => {
    expect(
      dueGroupReveal(facts({ birthday: { month: 2, day: 29 }, lastCutoff: "2027-01-01", today: "2027-03-07" }), rules),
    ).toMatchObject({ cutoff: "2027-02-28", occasions: ["birthday"] });
  });

  it("first run: starts from since, so a late switch-on still finds Christmas", () => {
    expect(dueGroupReveal(facts({ lastCutoff: null, today: "2027-01-20" }), rules)).toMatchObject({
      cutoff: "2026-12-25",
      late: true,
    });
    expect(
      dueGroupReveal(facts({ lastCutoff: null, birthday: { month: 1, day: 14 }, today: "2027-01-21" }), rules),
    ).toMatchObject({ occasions: ["christmas", "birthday"] });
  });

  it("stops a chain 365 days after its first date", () => {
    const anniversaries = [
      { month: 11, day: 1 }, { month: 12, day: 21 }, { month: 2, day: 9 }, { month: 3, day: 31 },
      { month: 5, day: 20 }, { month: 7, day: 9 }, { month: 8, day: 28 }, { month: 10, day: 17 },
    ];
    expect(
      dueGroupReveal(facts({ lastCutoff: "2026-10-20", anniversaries, today: "2028-03-01" }), rules),
    ).toMatchObject({ first: "2026-11-01", cutoff: "2027-11-01" });
  });
});

describe("dueValentineReveal", () => {
  it("AC-6b: a week after Valentine's Day", () => {
    expect(dueValentineReveal(facts({ today: "2027-02-21", valentines: true }), rules)).toEqual({
      first: "2027-02-14",
      cutoff: "2027-02-14",
      occasions: ["valentines_day"],
      late: false,
      holdValentineClaimsFrom: null,
    });
    expect(dueValentineReveal(facts({ today: "2027-02-20", valentines: true }), rules)).toBeNull();
  });

  it("is late after the catch-up days", () => {
    expect(dueValentineReveal(facts({ today: "2027-03-08", valentines: true }), rules)?.late).toBe(true);
  });
});

describe("Valentine's Day waits for a personal date soon after", () => {
  // The partner claimed on Feb 10, so this Valentine's Day counts.
  const after = { lastCutoff: "2026-12-25", valentines: true, valentineClaims: ["2027-02-10"] };

  it("a March 1 birthday: no Valentine's reveal on its own, one reveal for both on March 8", () => {
    const birthday = { month: 3, day: 1 };
    expect(dueValentineReveal(facts({ ...after, birthday, today: "2027-02-21" }), rules)).toBeNull();
    expect(dueGroupReveal(facts({ ...after, birthday, today: "2027-02-21" }), rules)).toBeNull();
    expect(dueGroupReveal(facts({ ...after, birthday, today: "2027-03-08" }), rules)).toMatchObject({
      first: "2027-02-14",
      cutoff: "2027-03-01",
      occasions: ["valentines_day", "birthday"],
    });
  });

  it("an anniversary from a friend linked back holds it the same way", () => {
    const anniversaries = [{ month: 3, day: 20 }];
    expect(dueValentineReveal(facts({ ...after, anniversaries, today: "2027-02-21" }), rules)).toBeNull();
  });

  it("a birthday more than 60 days after doesn't: Valentine's goes alone, the birthday later", () => {
    const birthday = { month: 4, day: 30 };
    expect(dueValentineReveal(facts({ ...after, birthday, today: "2027-02-21" }), rules)).toMatchObject({ cutoff: "2027-02-14" });
    expect(dueGroupReveal(facts({ ...after, birthday, today: "2027-05-07" }), rules)).toMatchObject({ occasions: ["birthday"] });
  });

  it("in the middle of a group, its word reads in date order", () => {
    const f = facts({ ...after, anniversaries: [{ month: 1, day: 20 }], birthday: { month: 3, day: 1 }, today: "2027-03-08" });
    // The Jan 20 anniversary chains to the Mar 1 birthday (40 days), with Valentine's between.
    expect(dueGroupReveal(f, rules)).toMatchObject({
      first: "2027-01-20",
      cutoff: "2027-03-01",
      occasions: ["anniversary", "valentines_day", "birthday"],
    });
  });

  it("Valentine's never makes an earlier date wait", () => {
    const anniversaries = [{ month: 1, day: 20 }];
    expect(dueGroupReveal(facts({ ...after, anniversaries, today: "2027-01-27" }), rules)).toMatchObject({
      cutoff: "2027-01-20",
      occasions: ["anniversary"],
    });
  });

  it("a partner who claimed nothing since Christmas doesn't make the birthday reveal name Valentine's", () => {
    const birthday = { month: 3, day: 1 };
    const noClaim = { ...after, valentineClaims: ["2026-12-20"], birthday, today: "2027-03-08" };
    expect(dueGroupReveal(facts(noClaim), rules)).toMatchObject({ first: "2027-03-01", occasions: ["birthday"] });
  });

  it("a date on Feb 14 itself: one reveal, named for both", () => {
    const anniversaries = [{ month: 2, day: 14 }];
    const f = facts({ ...after, anniversaries, today: "2027-02-21" });
    expect(dueValentineReveal(f, rules)).toBeNull();
    expect(dueGroupReveal(f, rules)).toMatchObject({ cutoff: "2027-02-14", occasions: ["anniversary", "valentines_day"] });
  });

  it("with no friend who has Valentine's on, the birthday reveal doesn't name it", () => {
    const birthday = { month: 3, day: 1 };
    expect(dueGroupReveal(facts({ lastCutoff: "2026-12-25", birthday, today: "2027-03-08" }), rules)).toMatchObject({
      first: "2027-03-01",
      occasions: ["birthday"],
    });
  });
});

describe("a reveal shortly before Valentine's Day holds back the partner's claims since Christmas", () => {
  it("a Feb 1 birthday joins Christmas, and the partner's claims after Christmas wait for Valentine's", () => {
    const f = facts({ birthday: { month: 2, day: 1 }, valentines: true, today: "2027-02-08" });
    expect(dueGroupReveal(f, rules)).toMatchObject({
      cutoff: "2027-02-01",
      occasions: ["christmas", "birthday"],
      holdValentineClaimsFrom: "2026-12-26",
    });
    expect(dueValentineReveal({ ...f, lastCutoff: "2027-02-01", today: "2027-02-21" }, rules)).toMatchObject({ cutoff: "2027-02-14" });
  });

  it("holds nothing with no friend who has Valentine's on", () => {
    const f = facts({ birthday: { month: 2, day: 1 }, today: "2027-02-08" });
    expect(dueGroupReveal(f, rules)?.holdValentineClaimsFrom).toBeNull();
  });

  it("holds nothing for a reveal more than 60 days before Valentine's Day", () => {
    expect(dueGroupReveal(facts({ valentines: true, lastCutoff: "2026-09-01", birthday: { month: 10, day: 1 }, today: "2026-10-08" }), rules)
      ?.holdValentineClaimsFrom).toBeNull();
  });

  it("Christmas alone holds nothing: the partner's Christmas claims are Christmas gifts", () => {
    expect(dueGroupReveal(facts({ valentines: true }), rules)?.holdValentineClaimsFrom).toBeNull();
  });
});

describe("a birthday saved after its date", () => {
  it("doesn't count that year, so editing it can't reveal claims early", () => {
    const birthday = { month: 10, day: 1, savedOn: "2026-10-05" };
    expect(dueGroupReveal(facts({ lastCutoff: null, since: "2026-09-01", birthday, today: "2026-10-09" }), rules)).toBeNull();
  });

  it("counts when saved on or before the day", () => {
    const birthday = { month: 10, day: 1, savedOn: "2026-10-01" };
    expect(dueGroupReveal(facts({ lastCutoff: null, since: "2026-09-01", birthday, today: "2026-10-08" }), rules)).toMatchObject({
      cutoff: "2026-10-01",
      occasions: ["birthday"],
    });
  });

  it("counts again the next year", () => {
    const birthday = { month: 10, day: 1, savedOn: "2026-10-05" };
    expect(dueGroupReveal(facts({ lastCutoff: "2026-12-25", birthday, today: "2027-10-08" }), rules)).toMatchObject({
      cutoff: "2027-10-01",
      occasions: ["birthday"],
    });
  });
});

describe("occasionWords", () => {
  it("joins the occasions in plain words", () => {
    expect(occasionWords(["christmas"])).toBe("Christmas");
    expect(occasionWords(["birthday", "christmas"])).toBe("birthday and Christmas");
    expect(occasionWords(["anniversary", "birthday", "christmas"])).toBe("anniversary, birthday and Christmas");
    expect(occasionWords(["valentines_day"])).toBe("Valentine's Day");
  });
});
