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
    expect(dueValentineReveal("2027-02-21", "2026-12-01", rules)).toEqual({
      first: "2027-02-14",
      cutoff: "2027-02-14",
      occasions: ["valentines_day"],
      late: false,
    });
    expect(dueValentineReveal("2027-02-20", "2026-12-01", rules)).toBeNull();
  });

  it("is late after the catch-up days", () => {
    expect(dueValentineReveal("2027-03-08", "2026-12-01", rules)?.late).toBe(true);
  });
});

describe("occasionWords", () => {
  it("speaks to the owner or neutrally", () => {
    expect(occasionWords(["birthday", "christmas"], "owner")).toBe("your birthday and Christmas");
    expect(occasionWords(["birthday", "christmas"], "neutral")).toBe("birthday and Christmas");
    expect(occasionWords(["anniversary", "birthday", "christmas"], "owner")).toBe(
      "your anniversary, your birthday and Christmas",
    );
    expect(occasionWords(["valentines_day"], "neutral")).toBe("Valentine's Day");
  });
});
