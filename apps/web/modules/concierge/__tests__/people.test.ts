import { relationshipLabel } from "@gifts-af/core";
import { describe, expect, it, vi } from "vitest";
import {
  addPerson,
  deletePerson,
  getPerson,
  importPeople,
  linkList,
  removeAddress,
  saveAddress,
  listPeople,
  saveBudgets,
  setOccasionEnabled,
  setPhoto,
  unlinkList,
  removeDatedOccasion,
  renamePerson,
  setBirthYear,
  setDatedOccasion,
  setRelationship,
} from "../people/service";
import { parseBudgetForm, type ImportRow, type PersonInput } from "../people/rules";
import { FakePeopleStore, ME, OTHER } from "./fake-people-store";

const TODAY = "2026-11-01";
const TOKEN = "3f2b8c1e-9d4a-4e6b-8a1f-0c5d7e9b2a46";
const NOT_FOUND = "That person wasn't found.";

const input = (over: Partial<PersonInput> = {}): PersonInput => ({
  name: "Mom",
  relationship: "mother",
  birthday: { month: 11, day: 20 },
  birthYear: 1960,
  anniversary: null,
  ...over,
});

function setup() {
  const store = new FakePeopleStore();
  const mine = store.seed(ME, { name: "Mine", relationship: "wife" }, [
    { kind: "birthday", month: 12, day: 1 },
    { kind: "christmas" },
    { kind: "anniversary", month: 6, day: 5 },
  ]);
  const theirs = store.seed(OTHER, { name: "Theirs" }, [{ kind: "birthday", month: 11, day: 3 }, { kind: "christmas" }]);
  return { store, mine, theirs };
}

describe("a stored relationship we don't list", () => {
  it("lists and shows the person without throwing", async () => {
    const store = new FakePeopleStore();
    const id = store.seed(ME, { name: "Old", relationship: "parent" }, [{ kind: "christmas" }]);
    const cards = await listPeople(store, TODAY);
    expect(cards.map((c) => c.name)).toEqual(["Old"]);
    const detail = await getPerson(store, id, TODAY);
    expect(detail?.name).toBe("Old");
    expect(relationshipLabel(detail!.relationship)).toBe("Other");
  });
});

describe("addPerson", () => {
  it("saves the person with the occasions their relationship implies and returns the id", async () => {
    const store = new FakePeopleStore();
    const result = await addPerson(store, input());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const kinds = store.occasionRows.filter((o) => o.personId === result.id).map((o) => o.kind);
    expect(kinds.sort()).toEqual(["birthday", "christmas", "mothers_day"]);
    expect(JSON.parse(store.writes[0].replace("createPerson ", ""))).toMatchObject({
      name: "Mom", relationship: "mother", birthYear: 1960, birthday: { month: 11, day: 20 },
    });
  });

  it("adds no birthday or anniversary without dates", async () => {
    const store = new FakePeopleStore();
    const result = await addPerson(store, input({ relationship: "wife", birthday: null, anniversary: null }));
    expect(result.ok).toBe(true);
    const kinds = store.occasionRows.map((o) => o.kind).sort();
    expect(kinds).toEqual(["christmas", "valentines_day"]);
  });

  it("returns an error when the database refuses", async () => {
    const store = new FakePeopleStore();
    store.createPerson = async () => {
      throw new Error("boom");
    };
    expect(await addPerson(store, input())).toEqual({
      ok: false,
      error: "That person couldn't be saved. Try again.",
    });
  });
});

// Adding the owner of a shared list, from its link (ALL-123 AC-7–9, 21).
describe("addPerson from a list link", () => {
  const NO_LONGER_WORKS = "This list link no longer works. Ask them for a new one.";
  const OWNER = "list-owner";

  function linkSetup() {
    const store = new FakePeopleStore();
    store.lists.set(TOKEN, OWNER);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const events = () => log.mock.calls.map((c) => JSON.parse(String(c[0])) as Record<string, unknown>);
    return { store, events };
  }

  it("adds and links the person in one go, and logs ids only", async () => {
    const { store, events } = linkSetup();
    const result = await addPerson(store, input({ name: "Sam", relationship: "friend" }), TOKEN);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(JSON.parse(store.writes[0].replace("createPerson ", ""))).toMatchObject({ name: "Sam", shareToken: TOKEN });
    expect(store.links.get(result.id)).toBe(TOKEN);
    expect(store.rows.get(result.id)!.linkedUserId).toBe(OWNER);
    const added = events().find((e) => e.event === "people.added_from_share");
    expect(added).toMatchObject({ person_id: result.id, user_id: ME });
    expect(JSON.stringify(added)).not.toContain("Sam");
  });

  it("sends no token and logs nothing extra without a link", async () => {
    const { store, events } = linkSetup();
    const result = await addPerson(store, input());
    expect(result.ok).toBe(true);
    expect(JSON.parse(store.writes[0].replace("createPerson ", "")).shareToken ?? null).toBeNull();
    expect(events().some((e) => e.event === "people.added_from_share")).toBe(false);
  });

  it("points at the person already linked to this list and adds nobody", async () => {
    const { store, events } = linkSetup();
    const first = await addPerson(store, input({ name: "Sam", relationship: "friend" }), TOKEN);
    if (!first.ok) throw new Error("first add failed");
    const again = await addPerson(store, input({ name: "Samuel", relationship: "friend" }), TOKEN);
    expect(again).toEqual({ ok: false, error: "Sam is already in your people.", existingId: first.id });
    expect((await store.people()).map((p) => p.name)).toEqual(["Sam"]);
    expect(events().filter((e) => e.event === "people.added_from_share")).toHaveLength(1);
  });

  it("says the link no longer works when the list is gone or reset", async () => {
    const { store } = linkSetup();
    store.lists.clear();
    expect(await addPerson(store, input(), TOKEN)).toEqual({ ok: false, error: NO_LONGER_WORKS });
    expect(await store.people()).toEqual([]);
  });

  it("refuses a malformed token without asking the database", async () => {
    const { store } = linkSetup();
    expect(await addPerson(store, input(), "not-a-token")).toEqual({ ok: false, error: NO_LONGER_WORKS });
    expect(store.writes).toEqual([]);
  });

  it("refuses the caller's own list", async () => {
    const { store } = linkSetup();
    store.lists.set(TOKEN, ME);
    expect(await addPerson(store, input(), TOKEN)).toEqual({ ok: false, error: "That's your own list." });
    expect(await store.people()).toEqual([]);
  });
});

describe("listPeople", () => {
  it("sorts by next occasion date, then name, with people who have none last", async () => {
    const store = new FakePeopleStore();
    store.seed(ME, { name: "Zed" }, [{ kind: "birthday", month: 11, day: 20 }]);
    store.seed(ME, { name: "Amy" }, [{ kind: "birthday", month: 11, day: 20 }]);
    store.seed(ME, { name: "Bob" }, [{ kind: "christmas" }]);
    store.seed(ME, { name: "Cy" }, [{ kind: "christmas", enabled: false }]);
    store.seed(ME, { name: "Abe" });
    store.seed(OTHER, { name: "Intruder" }, [{ kind: "birthday", month: 11, day: 2 }]);

    const cards = await listPeople(store, TODAY);
    expect(cards.map((c) => c.name)).toEqual(["Amy", "Zed", "Bob", "Abe", "Cy"]);
    expect(cards[0].next).toEqual({ kind: "birthday", date: "2026-11-20" });
    expect(cards[2].next).toEqual({ kind: "christmas", date: "2026-12-25" });
    expect(cards[3].next).toBeNull();
  });

  it("reports the card fields, signing photo paths", async () => {
    const store = new FakePeopleStore();
    store.seed(ME, { name: "Pic", photoPath: "me/p1/a.jpg", linkedUserId: "u2", relationship: "sister" }, [
      { kind: "birthday", month: 3, day: 3 },
    ]);
    store.seed(ME, { name: "NoPic" });
    const cards = await listPeople(store, TODAY);
    const pic = cards.find((c) => c.name === "Pic")!;
    expect(pic).toMatchObject({
      relationship: "sister", photoUrl: "https://signed.test/me/p1/a.jpg", keepsList: true, hasBirthday: true,
    });
    const none = cards.find((c) => c.name === "NoPic")!;
    expect(none).toMatchObject({ photoUrl: null, keepsList: false, hasBirthday: false });
    expect(store.signed).toEqual([["me/p1/a.jpg"]]);
  });

  it("drops an occasion from next when it is turned off", async () => {
    const { store, mine } = setup();
    expect((await listPeople(store, TODAY))[0].next).toEqual({ kind: "birthday", date: "2026-12-01" });
    expect(await setOccasionEnabled(store, mine, "birthday", false)).toEqual({ ok: true });
    expect((await listPeople(store, TODAY))[0].next).toEqual({ kind: "christmas", date: "2026-12-25" });
  });
});

describe("getPerson", () => {
  it("returns the detail with dates, order-by dates and budgets", async () => {
    const { store, mine } = setup();
    store.budgetRows.push({ personId: mine, kind: "christmas", cents: 7500 }, { personId: mine, kind: "any", cents: 6000 });
    store.defaults.set(store.rows.get(mine)!.relationship, 4000);
    store.rows.get(mine)!.birthYear = 1990;
    store.rows.get(mine)!.photoPath = `${ME}/${mine}/a.jpg`;
    const p = await getPerson(store, mine, TODAY);
    expect(p).toMatchObject({
      id: mine, photoPath: `${ME}/${mine}/a.jpg`, name: "Mine", birthYear: 1990, birthday: { month: 12, day: 1 }, anniversary: { month: 6, day: 5 },
      baseBudgetCents: 6000, defaultBudgetCents: 4000,
    });
    // The base row (kind any) is never an occasion.
    expect(p!.occasions.some((o) => (o.kind as string) === "any")).toBe(false);
    const byKind = Object.fromEntries(p!.occasions.map((o) => [o.kind, o]));
    expect(byKind.christmas).toEqual({
      kind: "christmas", enabled: true, date: "2026-12-25", orderBy: { date: "2026-12-16", fast: false },
      budgetCents: 7500,
    });
    // 7 days + 2 buffer before 1 Dec is 22 Nov; still ahead.
    expect(byKind.birthday.orderBy).toEqual({ date: "2026-11-22", fast: false });
    expect(byKind.birthday.budgetCents).toBeNull();
    expect(p!.occasions.map((o) => o.kind)).toEqual([
      "birthday", "christmas", "valentines_day", "mothers_day", "anniversary", "fathers_day",
    ]);
  });

  it("uses the fast deadline when the normal one has passed, and null when too late", async () => {
    const store = new FakePeopleStore();
    const id = store.seed(ME, { name: "Late" }, [
      { kind: "birthday", month: 11, day: 8 }, // normal 30 Oct passed; fast 4 Nov
      { kind: "anniversary", month: 11, day: 2 }, // fast 29 Oct passed
    ]);
    const p = await getPerson(store, id, TODAY);
    const byKind = Object.fromEntries(p!.occasions.map((o) => [o.kind, o]));
    expect(byKind.birthday.orderBy).toEqual({ date: "2026-11-04", fast: true });
    expect(byKind.anniversary.orderBy).toBeNull();
  });

  it("has no order-by date for a switched-off occasion", async () => {
    const { store, mine } = setup();
    await setOccasionEnabled(store, mine, "christmas", false);
    const p = await getPerson(store, mine, TODAY);
    expect(p!.occasions.find((o) => o.kind === "christmas")).toMatchObject({ enabled: false, orderBy: null });
  });

  it("returns null for an id that is not a UUID, without asking the store", async () => {
    const { store } = setup();
    const spy = vi.spyOn(store, "person");
    expect(await getPerson(store, "abc", TODAY)).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it("returns null for an unknown, deleted or someone else's person", async () => {
    const { store, mine, theirs } = setup();
    expect(await getPerson(store, "nope", TODAY)).toBeNull();
    expect(await getPerson(store, theirs, TODAY)).toBeNull();
    await deletePerson(store, mine);
    expect(await getPerson(store, mine, TODAY)).toBeNull();
  });
});

describe("a malformed id", () => {
  it("is a not-found error from a mutation, with no writes", async () => {
    const { store } = setup();
    expect(await setOccasionEnabled(store, "abc", "christmas", false)).toEqual({
      ok: false, error: "That person wasn't found.",
    });
    expect(store.writes).toEqual([]);
  });
});

describe("one field at a time (ALL-127)", () => {
  const occasionsOf = (store: FakePeopleStore, id: string) => store.occasionRows.filter((o) => o.personId === id);

  it("renamePerson changes only the name, trimmed", async () => {
    const { store, mine } = setup();
    store.rows.get(mine)!.birthYear = 1960;
    expect(await renamePerson(store, mine, "  Mama  ")).toEqual({ ok: true });
    expect(store.rows.get(mine)).toMatchObject({ name: "Mama", relationship: "wife", birthYear: 1960 });
    expect(store.writes).toEqual([`updatePersonFields ${mine} {"name":"Mama"}`]);
  });

  it("renamePerson refuses an empty or too-long name, with no writes", async () => {
    const { store, mine } = setup();
    expect(await renamePerson(store, mine, "   ")).toEqual({ ok: false, error: "Enter a name." });
    expect(await renamePerson(store, mine, "x".repeat(121))).toEqual({ ok: false, error: "Enter a name." });
    expect(store.writes).toEqual([]);
    expect(store.rows.get(mine)!.name).toBe("Mine");
  });

  it("setRelationship changes only the relationship, and refuses one we don't list", async () => {
    const { store, mine } = setup();
    expect(await setRelationship(store, mine, "aunt")).toEqual({ ok: true });
    expect(store.rows.get(mine)).toMatchObject({ name: "Mine", relationship: "aunt" });
    expect(store.writes).toEqual([`updatePersonFields ${mine} {"relationship":"aunt"}`]);
    expect(await setRelationship(store, mine, "parent")).toEqual({ ok: false, error: "Pick a relationship." });
    expect(store.writes).toHaveLength(1);
  });

  it("setRelationship leaves every occasion alone, even the anniversary", async () => {
    const { store, mine } = setup();
    const before = JSON.stringify(occasionsOf(store, mine));
    await setRelationship(store, mine, "partner");
    expect(JSON.stringify(occasionsOf(store, mine))).toBe(before);
  });

  it("setBirthYear changes only the year; null clears it; out of range is refused", async () => {
    const { store, mine } = setup();
    expect(await setBirthYear(store, mine, 1960, 2026)).toEqual({ ok: true });
    expect(store.rows.get(mine)).toMatchObject({ name: "Mine", birthYear: 1960 });
    expect(await setBirthYear(store, mine, null, 2026)).toEqual({ ok: true });
    expect(store.rows.get(mine)!.birthYear).toBeNull();
    const bad = { ok: false, error: "Enter a birth year between 1900 and this year." };
    expect(await setBirthYear(store, mine, 1899, 2026)).toEqual(bad);
    expect(await setBirthYear(store, mine, 2027, 2026)).toEqual(bad);
    expect(await setBirthYear(store, mine, 1960.5, 2026)).toEqual(bad);
    expect(store.writes).toEqual([
      `updatePersonFields ${mine} {"birthYear":1960}`,
      `updatePersonFields ${mine} {"birthYear":null}`,
    ]);
  });

  it("setBirthYear refuses a year for someone with no birthday, but can still clear one", async () => {
    const store = new FakePeopleStore();
    const id = store.seed(ME, { name: "No date", relationship: "friend" }, [{ kind: "christmas" }]);
    expect(await setBirthYear(store, id, 1960, 2026)).toEqual({ ok: false, error: "Add a birthday first." });
    expect(await setBirthYear(store, id, null, 2026)).toEqual({ ok: true });
    expect(store.writes).toEqual([`updatePersonFields ${id} {"birthYear":null}`]);
  });

  it("setDatedOccasion moves the existing birthday, keeping its id and switch", async () => {
    const { store, mine } = setup();
    await setOccasionEnabled(store, mine, "birthday", false);
    const before = { ...occasionsOf(store, mine).find((o) => o.kind === "birthday")! };
    expect(await setDatedOccasion(store, mine, "birthday", { month: 11, day: 30 }, TODAY)).toEqual({ ok: true });
    expect(occasionsOf(store, mine).filter((o) => o.kind === "birthday")).toEqual([{ ...before, month: 11, day: 30 }]);
    expect(before.enabled).toBe(false);
    expect(store.writes.at(-1)).toBe(`moveOccasion ${before.id}`);
  });

  describe("what saving a moved date says", () => {
    const NOTHING = { setFor: null, given: [] as string[], paid: true };
    async function moved(rounds: FakePeopleStore["rounds"], to: { month: number; day: number }, today = "2026-11-24", from = { month: 12, day: 28 }, enabled = true) {
      const store = new FakePeopleStore();
      const id = store.seed(ME, { name: "Pat" }, [{ kind: "birthday", ...from, enabled }]);
      store.rounds = rounds;
      return setDatedOccasion(store, id, "birthday", to, today);
    }
    const SET = "A gift is already set for Dec 28. It keeps that date.";
    const LATE = " It may arrive after the new date.";
    const TOO_LATE = "It's too late to send a gift for this one. The next one starts as usual.";

    it("a gift that's set keeps its date (AC-12)", async () => {
      expect(await moved({ ...NOTHING, setFor: "2026-12-28" }, { month: 12, day: 30 })).toEqual({ ok: true, note: SET });
      expect(await moved({ ...NOTHING, setFor: "2026-12-28" }, { month: 1, day: 5 })).toEqual({ ok: true, note: SET });
    });
    it("and may be late for an earlier date, across New Year or one that's passed (AC-12)", async () => {
      expect(await moved({ ...NOTHING, setFor: "2026-12-28" }, { month: 12, day: 20 })).toEqual({ ok: true, note: SET + LATE });
      expect(await moved({ ...NOTHING, setFor: "2026-12-28" }, { month: 11, day: 10 })).toEqual({ ok: true, note: SET + LATE });
      expect(await moved({ ...NOTHING, setFor: "2027-01-05" }, { month: 12, day: 28 }, "2026-11-24", { month: 1, day: 5 })).toEqual({
        ok: true,
        note: "A gift is already set for Jan 5. It keeps that date." + LATE,
      });
    });
    it("says when it's too late to ship, this side of New Year or the other (AC-13)", async () => {
      expect(await moved(NOTHING, { month: 11, day: 26 })).toEqual({ ok: true, note: TOO_LATE });
      expect(await moved(NOTHING, { month: 1, day: 2 }, "2026-12-31")).toEqual({ ok: true, note: TOO_LATE });
      expect(await moved(NOTHING, { month: 12, day: 30 })).toEqual({ ok: true });
    });
    it("but not when that would be untrue (AC-13)", async () => {
      expect(await moved({ ...NOTHING, paid: false }, { month: 11, day: 26 })).toEqual({ ok: true });
      expect(await moved(NOTHING, { month: 11, day: 26 }, "2026-11-24", undefined, false)).toEqual({ ok: true });
      expect(await moved({ ...NOTHING, given: ["2026-11-20"] }, { month: 11, day: 26 })).toEqual({ ok: true });
      // Last year's gift isn't this year's.
      expect(await moved({ ...NOTHING, given: ["2025-11-20"] }, { month: 11, day: 26 })).toEqual({ ok: true, note: TOO_LATE });
    });
    it("says nothing with the switch off, for the same date, or when it can't be read (AC-14)", async () => {
      expect(await moved(null, { month: 11, day: 26 })).toEqual({ ok: true });
      expect(await moved({ ...NOTHING, setFor: "2026-12-28" }, { month: 12, day: 28 })).toEqual({ ok: true });
      const store = new FakePeopleStore();
      const id = store.seed(ME, { name: "Pat" }, [{ kind: "birthday", month: 12, day: 28 }]);
      store.failGiftsAround = true;
      expect(await setDatedOccasion(store, id, "birthday", { month: 11, day: 26 }, "2026-11-24")).toEqual({ ok: true });
      expect(store.writes.at(-1)).toContain("moveOccasion");
    });
  });

  it("setDatedOccasion adds the occasion only when there is none", async () => {
    const store = new FakePeopleStore();
    const id = store.seed(ME, { name: "Pat" }, [{ kind: "christmas" }]);
    expect(await setDatedOccasion(store, id, "anniversary", { month: 2, day: 29 }, TODAY)).toEqual({ ok: true });
    expect(occasionsOf(store, id).filter((o) => o.kind === "anniversary")).toEqual([
      expect.objectContaining({ month: 2, day: 29, enabled: true }),
    ]);
    expect(store.writes).toEqual([`addOccasion ${id} anniversary`]);
  });

  it("setDatedOccasion writes nothing when the date hasn't changed", async () => {
    const { store, mine } = setup();
    expect(await setDatedOccasion(store, mine, "birthday", { month: 12, day: 1 }, TODAY)).toEqual({ ok: true });
    expect(store.writes).toEqual([]);
  });

  it("setDatedOccasion refuses a date that doesn't exist, with no writes", async () => {
    const { store, mine } = setup();
    for (const date of [{ month: 2, day: 31 }, { month: 13, day: 1 }, { month: 4, day: 0 }, { month: 1.5, day: 2 }]) {
      expect(await setDatedOccasion(store, mine, "birthday", date, TODAY)).toEqual({ ok: false, error: "That date doesn't exist." });
    }
    expect(store.writes).toEqual([]);
  });

  it("removeDatedOccasion('birthday') clears the birth year first, then removes the occasion", async () => {
    const { store, mine } = setup();
    store.rows.get(mine)!.birthYear = 1960;
    const birthday = occasionsOf(store, mine).find((o) => o.kind === "birthday")!;
    expect(await removeDatedOccasion(store, mine, "birthday")).toEqual({ ok: true });
    expect(store.rows.get(mine)!.birthYear).toBeNull();
    expect(occasionsOf(store, mine).map((o) => o.kind)).toEqual(["christmas", "anniversary"]);
    expect(store.writes).toEqual([`updatePersonFields ${mine} {"birthYear":null}`, `removeOccasion ${birthday.id}`]);
  });

  it("removeDatedOccasion('anniversary') removes only the anniversary", async () => {
    const { store, mine } = setup();
    store.rows.get(mine)!.birthYear = 1960;
    const anniversary = occasionsOf(store, mine).find((o) => o.kind === "anniversary")!;
    expect(await removeDatedOccasion(store, mine, "anniversary")).toEqual({ ok: true });
    expect(store.rows.get(mine)!.birthYear).toBe(1960);
    expect(store.writes).toEqual([`removeOccasion ${anniversary.id}`]);
  });

  it("removeDatedOccasion with nothing to remove is a success with no writes", async () => {
    const store = new FakePeopleStore();
    const id = store.seed(ME, { name: "Pat" }, [{ kind: "christmas" }]);
    expect(await removeDatedOccasion(store, id, "anniversary")).toEqual({ ok: true });
    expect(store.writes).toEqual([]);
  });

  // Review of PR 1 (E6): a failed write logs one event with ids and the code, never free text.
  it("logs a failed write as person.save_failed, with ids and the code only", async () => {
    const { store, mine } = setup();
    vi.spyOn(store, "updatePersonFields").mockRejectedValue(
      Object.assign(new Error("Updating a person failed: bad row (Mama Secret)"), { code: "XX000" }),
    );
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await renamePerson(store, mine, "Mama Secret")).toEqual({ ok: false, error: "That couldn't be saved. Try again." });
    const errors = error.mock.calls;
    const events = log.mock.calls.map((c) => JSON.parse(String(c[0])));
    error.mockRestore();
    log.mockRestore();
    expect(errors).toEqual([]);
    expect(events).toEqual([expect.objectContaining({ event: "person.save_failed", person_id: mine, code: "XX000" })]);
    expect(Object.keys(events[0]).sort()).toEqual(["at", "code", "event", "person_id"]);
  });

  it("removeDatedOccasion stops if clearing the year changed no row", async () => {
    const { store, mine } = setup();
    store.noRows.add("updatePersonFields");
    expect(await removeDatedOccasion(store, mine, "birthday")).toEqual({ ok: false, error: NOT_FOUND });
    expect(occasionsOf(store, mine).some((o) => o.kind === "birthday")).toBe(true);
  });
});

describe("saveBudgets (ALL-120)", () => {
  it("saves the base and occasion amounts for the caller's own person, and logs ids only", async () => {
    const { store, mine } = setup();
    const log = vi.fn();
    expect(await saveBudgets(store, log, mine, { any: 7500, christmas: null })).toEqual({ ok: true });
    expect(store.writes).toEqual([`saveBudgets ${mine} {"any":7500,"christmas":null}`]);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith("budgets.save", { user_id: ME, person_id: mine });
  });

  it("says the person wasn't found for someone else's person, and saves nothing", async () => {
    const { store, theirs } = setup();
    expect(await saveBudgets(store, vi.fn(), theirs, { any: 7500 })).toEqual({ ok: false, error: "That person wasn't found." });
    expect(store.writes).toEqual([]);
  });

  it("says the person wasn't found when the database refuses them (P0002)", async () => {
    const { store, mine } = setup();
    vi.spyOn(store, "saveBudgets").mockRejectedValue(Object.assign(new Error("Person not found"), { code: "P0002" }));
    expect(await saveBudgets(store, vi.fn(), mine, { any: 7500 })).toEqual({ ok: false, error: "That person wasn't found." });
  });
});

describe("parseBudgetForm (ALL-120)", () => {
  function form(fields: Record<string, string>): FormData {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    return f;
  }

  it("reads the base and each sent occasion; an empty field is null", () => {
    expect(parseBudgetForm(form({ any: "75", christmas: "", mothers_day: "50.50" }))).toEqual({
      ok: true,
      amounts: { any: 7500, christmas: null, mothers_day: 5050 },
    });
  });

  it("ignores fields that aren't budget kinds, and kinds that weren't sent", () => {
    expect(parseBudgetForm(form({ any: "75", bogus: "10", id: "x" }))).toEqual({ ok: true, amounts: { any: 7500 } });
  });

  it("returns a message for each bad field", () => {
    expect(parseBudgetForm(form({ any: "abc", christmas: "99999999999", birthday: "20" }))).toEqual({
      ok: false,
      errors: { any: "Enter an amount like 75 or 75.50.", christmas: "That amount is too large." },
    });
  });
});

describe("linking a list", () => {
  it("links with a valid share link and shows the person keeps a list", async () => {
    const { store, mine } = setup();
    store.lists.set(TOKEN, "list-owner");
    expect(await linkList(store, mine, `https://giftsaf.test/share/${TOKEN}`)).toEqual({ ok: true });
    expect(store.rows.get(mine)!.linkedUserId).toBe("list-owner");
    expect((await listPeople(store, TODAY)).find((c) => c.id === mine)!.keepsList).toBe(true);
  });

  it("explains an unknown link", async () => {
    const { store, mine } = setup();
    expect(await linkList(store, mine, TOKEN)).toEqual({
      ok: false,
      error: "That link doesn't match a GiftsAF list.",
    });
  });

  it("explains the buyer's own list", async () => {
    const { store, mine } = setup();
    store.lists.set(TOKEN, ME);
    expect(await linkList(store, mine, TOKEN)).toEqual({ ok: false, error: "That's your own list." });
  });

  it("rejects text that is not a share link without calling the database", async () => {
    const { store, mine } = setup();
    const result = await linkList(store, mine, "hello");
    expect(result.ok).toBe(false);
    expect(store.writes).toEqual([]);
  });

  it("unlinks", async () => {
    const { store, mine } = setup();
    store.rows.get(mine)!.linkedUserId = "list-owner";
    expect(await unlinkList(store, mine)).toEqual({ ok: true });
    expect(store.rows.get(mine)!.linkedUserId).toBeNull();
  });
});

describe("deletePerson and setPhoto", () => {
  it("hides a deleted person from the list", async () => {
    const { store, mine } = setup();
    expect(await deletePerson(store, mine)).toEqual({ ok: true });
    expect((await listPeople(store, TODAY)).map((c) => c.id)).not.toContain(mine);
  });

  it("sets and clears a photo inside the caller's own folder", async () => {
    const { store, mine } = setup();
    expect(await setPhoto(store, mine, `${ME}/${mine}/a.jpg`)).toEqual({ ok: true });
    expect(store.rows.get(mine)!.photoPath).toBe(`${ME}/${mine}/a.jpg`);
    expect(await setPhoto(store, mine, null)).toEqual({ ok: true });
    expect(store.rows.get(mine)!.photoPath).toBeNull();
  });

  it("refuses a photo path outside the caller's folder for that person", async () => {
    const { store, mine } = setup();
    for (const path of [`${OTHER}/${mine}/a.jpg`, `${ME}/other-person/a.jpg`, `${ME}/${mine}/../x.jpg`]) {
      expect((await setPhoto(store, mine, path)).ok).toBe(false);
    }
    expect(store.writes).toEqual([]);
  });
});

describe("another user's person, or nobody", () => {
  const calls: [string, (s: FakePeopleStore, id: string) => Promise<{ ok: boolean }>][] = [
    ["renamePerson", (s, id) => renamePerson(s, id, "New")],
    ["setRelationship", (s, id) => setRelationship(s, id, "aunt")],
    ["setBirthYear", (s, id) => setBirthYear(s, id, 1960, 2026)],
    ["setDatedOccasion", (s, id) => setDatedOccasion(s, id, "birthday", { month: 1, day: 1 }, TODAY)],
    ["removeDatedOccasion", (s, id) => removeDatedOccasion(s, id, "birthday")],
    ["setOccasionEnabled", (s, id) => setOccasionEnabled(s, id, "christmas", false)],
    ["saveBudgets", (s, id) => saveBudgets(s, () => {}, id, { christmas: 100 })],
    ["linkList", (s, id) => { s.lists.set(TOKEN, "x"); return linkList(s, id, TOKEN); }],
    ["unlinkList", (s, id) => unlinkList(s, id)],
    ["setPhoto", (s, id) => setPhoto(s, id, `${ME}/${id}/a.jpg`)],
    ["deletePerson", (s, id) => deletePerson(s, id)],
  ];

  it.each(calls)("%s returns an error and changes nothing", async (_name, call) => {
    const { store, theirs } = setup();
    const before = JSON.stringify([store.occasionRows, store.budgetRows, [...store.rows], [...store.deleted]]);
    const result = await call(store, theirs);
    expect(result).toEqual({ ok: false, error: NOT_FOUND });
    expect(store.writes).toEqual([]);
    expect(JSON.stringify([store.occasionRows, store.budgetRows, [...store.rows], [...store.deleted]])).toBe(before);
  });

  it.each(calls)("%s refuses an unknown person", async (_name, call) => {
    const { store } = setup();
    expect(await call(store, "nope")).toEqual({ ok: false, error: NOT_FOUND });
    expect(store.writes).toEqual([]);
  });

  it("enabling a holiday the person lacks creates it, enabled, without a date", async () => {
    const { store, mine } = setup();
    expect(await setOccasionEnabled(store, mine, "mothers_day", true)).toEqual({ ok: true });
    expect(store.occasionRows.find((o) => o.personId === mine && o.kind === "mothers_day")).toMatchObject({
      enabled: true, month: null, day: null,
    });
    expect(store.writes).toEqual([`addOccasion ${mine} mothers_day`]);
  });

  it("turning off a holiday the person lacks is a no-op success", async () => {
    const { store, mine } = setup();
    expect(await setOccasionEnabled(store, mine, "fathers_day", false)).toEqual({ ok: true });
    expect(store.writes).toEqual([]);
  });

  it("enabling a missing birthday still errors, since it needs a date", async () => {
    const store = new FakePeopleStore();
    const id = store.seed(ME, { name: "Pat" }, [{ kind: "christmas" }]);
    expect((await setOccasionEnabled(store, id, "birthday", true)).ok).toBe(false);
    expect(store.writes).toEqual([]);
  });

  it("enabling a missing holiday on another user's person errors with no writes", async () => {
    const { store, theirs } = setup();
    expect(await setOccasionEnabled(store, theirs, "mothers_day", true)).toEqual({ ok: false, error: NOT_FOUND });
    expect(store.writes).toEqual([]);
  });

  it("getPerson lists all four holidays, missing ones switched off, ordered by date", async () => {
    const store = new FakePeopleStore();
    const id = store.seed(ME, { name: "Pat" }, [{ kind: "christmas" }]);
    const p = await getPerson(store, id, TODAY);
    expect(p!.occasions.map((o) => o.kind)).toEqual(["christmas", "valentines_day", "mothers_day", "fathers_day"].sort(
      (a, b) => p!.occasions.find((o) => o.kind === a)!.date.localeCompare(p!.occasions.find((o) => o.kind === b)!.date),
    ));
    const mothers = p!.occasions.find((o) => o.kind === "mothers_day");
    expect(mothers).toEqual({
      kind: "mothers_day", enabled: false, date: "2027-05-09", orderBy: null, budgetCents: null,
    });
    expect(p!.occasions.find((o) => o.kind === "christmas")!.enabled).toBe(true);
    expect(p!.occasions).toHaveLength(4);
  });
});

describe("when the database says no row changed", () => {
  it("renamePerson reports an error", async () => {
    const { store, mine } = setup();
    store.noRows.add("updatePersonFields");
    expect(await renamePerson(store, mine, "New")).toEqual({ ok: false, error: NOT_FOUND });
  });

  it("setOccasionEnabled reports an error", async () => {
    const { store, mine } = setup();
    store.noRows.add("setEnabled");
    expect(await setOccasionEnabled(store, mine, "christmas", false)).toEqual({ ok: false, error: NOT_FOUND });
    expect(store.occasionRows.find((o) => o.kind === "christmas" && o.personId === mine)!.enabled).toBe(true);
  });

  it("setPhoto reports an error", async () => {
    const { store, mine } = setup();
    store.noRows.add("setPhotoPath");
    expect(await setPhoto(store, mine, `${ME}/${mine}/a.jpg`)).toEqual({ ok: false, error: NOT_FOUND });
  });

  it("a moved birthday that changes no row is an error", async () => {
    const { store, mine } = setup();
    store.noRows.add("moveOccasion");
    expect(await setDatedOccasion(store, mine, "birthday", { month: 1, day: 9 }, TODAY)).toEqual({ ok: false, error: NOT_FOUND });
  });
});

// ─── Google Contacts import (ALL-24) ────────────────────────────────────────

describe("importPeople", () => {
  const PHOTO = "https://lh3.googleusercontent.com/cm/ABC=s100";
  const row = (over: Partial<ImportRow> = {}): ImportRow => ({
    googleId: "people/c111",
    name: "Jane Allen",
    relationship: "mother",
    birthday: { month: 3, day: 14 },
    birthYear: 1960,
    address: {
      firstName: "Jane", lastName: "Allen", line1: "1 Elm St", line2: null,
      city: "Springfield", state: "IL", zip: "62701", country: "US",
    },
    photoUrl: null,
    ...over,
  });
  const image = (bytes = 2048, type = "image/jpeg") =>
    new Response(new Uint8Array(bytes), { status: 200, headers: { "content-type": type } });
  const deps = (fetch: typeof globalThis.fetch = vi.fn()) => ({ fetch, newId: () => "photo-1" });
  const sam = row({ googleId: "people/c222", name: "Sam", relationship: "friend", birthday: null, birthYear: null, address: null });

  it("adds each person with their relationship's occasions, birthday, Google id and address (AC-3)", async () => {
    const store = new FakePeopleStore();
    const result = await importPeople(store, [row(), sam], deps());
    expect(result).toMatchObject({ ok: true, added: 2, skipped: 0, failed: 0, photosMissed: 0, firstAdded: { name: "Jane Allen" } });
    const people = await store.people();
    const mom = people.find((p) => p.name === "Jane Allen")!;
    const friend = people.find((p) => p.name === "Sam")!;
    expect(mom).toMatchObject({ relationship: "mother", birthYear: 1960 });
    const kinds = (id: string) => store.occasionRows.filter((o) => o.personId === id).map((o) => o.kind).sort();
    expect(kinds(mom.id)).toEqual(["birthday", "christmas", "mothers_day"]);
    expect(store.occasionRows.find((o) => o.personId === mom.id && o.kind === "birthday")).toMatchObject({ month: 3, day: 14 });
    expect(kinds(friend.id)).toEqual(["christmas"]);
    expect(store.googleIds.get(mom.id)).toBe("people/c111");
    expect(store.addresses.get(mom.id)).toMatchObject({ line1: "1 Elm St", city: "Springfield" });
  });

  it("skips contacts already imported (AC-7)", async () => {
    const store = new FakePeopleStore();
    await importPeople(store, [row()], deps());
    const again = await importPeople(store, [row(), row({ googleId: "people/c333", name: "New" })], deps());
    expect(again).toMatchObject({ added: 1, skipped: 1, failed: 0 });
    expect((await store.people()).filter((p) => p.name === "Jane Allen")).toHaveLength(1);
  });

  it("counts a duplicate the database refuses as skipped, for two imports at once (AC-7)", async () => {
    const store = new FakePeopleStore();
    await importPeople(store, [row()], deps());
    store.importedContactIds = async () => [];
    expect(await importPeople(store, [row()], deps())).toMatchObject({ added: 0, skipped: 1, failed: 0 });
  });

  it("copies a Google photo into the buyer's own folder at our size (AC-6)", async () => {
    const store = new FakePeopleStore();
    const fetch = vi.fn(async () => image());
    const result = await importPeople(store, [row({ photoUrl: PHOTO })], deps(fetch));
    expect(result).toMatchObject({ added: 1, photosMissed: 0 });
    expect(fetch).toHaveBeenCalledWith(
      "https://lh3.googleusercontent.com/cm/ABC=s512",
      expect.objectContaining({ redirect: "error" }),
    );
    const [mom] = await store.people();
    expect(store.uploads).toEqual([{ path: `${ME}/${mom.id}/photo-1.jpg`, bytes: 2048, contentType: "image/jpeg" }]);
    expect(mom.photoPath).toBe(`${ME}/${mom.id}/photo-1.jpg`);
  });

  it.each([
    ["Google answers with an error", 10_485_760, async () => new Response("no", { status: 404 })],
    ["it isn't an image", 10_485_760, async () => image(100, "text/html")],
    ["it's bigger than the photo limit", 10, async () => image(20)],
    ["the network fails", 10_485_760, async () => { throw new Error("offline"); }],
  ])("still adds the person when %s, without a photo", async (_what, maxBytes, answer) => {
    const store = new FakePeopleStore();
    store.photoSize = { ...store.photoSize, maxBytes };
    const result = await importPeople(store, [row({ photoUrl: PHOTO })], deps(vi.fn(answer)));
    expect(result).toMatchObject({ added: 1, photosMissed: 1 });
    const [mom] = await store.people();
    expect(mom.photoPath).toBeNull();
    expect(store.uploads).toEqual([]);
  });

  it("skips a photo whose stated size is over the limit without reading it (review on PR #39)", async () => {
    const store = new FakePeopleStore();
    store.photoSize = { ...store.photoSize, maxBytes: 100 };
    const body = new ReadableStream({ pull: () => { throw new Error("the body was read"); } });
    const answer = new Response(body, { headers: { "content-type": "image/jpeg", "content-length": "5000" } });
    const result = await importPeople(store, [row({ photoUrl: PHOTO })], deps(vi.fn(async () => answer)));
    expect(result).toMatchObject({ added: 1, photosMissed: 1 });
    expect(store.uploads).toEqual([]);
  });

  it("stops reading a photo once it passes the limit, even without a stated size", async () => {
    const store = new FakePeopleStore();
    store.photoSize = { ...store.photoSize, maxBytes: 100 };
    let chunks = 0;
    const body = new ReadableStream<Uint8Array>({
      pull: (c) => { chunks++; c.enqueue(new Uint8Array(60)); if (chunks > 50) c.close(); },
    });
    const answer = new Response(body, { headers: { "content-type": "image/jpeg" } });
    const result = await importPeople(store, [row({ photoUrl: PHOTO })], deps(vi.fn(async () => answer)));
    expect(result).toMatchObject({ photosMissed: 1 });
    expect(chunks).toBeLessThan(5);
  });

  it("gives each photo fetch the timeout from settings", async () => {
    const store = new FakePeopleStore();
    store.photoSize = { ...store.photoSize, timeoutMs: 1234 };
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const fetch = vi.fn(async () => image());
    await importPeople(store, [row({ photoUrl: PHOTO })], deps(fetch));
    expect(timeout).toHaveBeenCalledWith(1234);
    expect((fetch.mock.calls[0] as unknown as [string, RequestInit])[1]).toMatchObject({ signal: expect.any(AbortSignal) });
    timeout.mockRestore();
  });

  it("copies photos a few at a time, not one after another (review on PR #39)", async () => {
    const store = new FakePeopleStore();
    store.photoSize = { ...store.photoSize, concurrency: 3 };
    let running = 0;
    let most = 0;
    const fetch = vi.fn(async () => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return image();
    });
    const rows = Array.from({ length: 7 }, (_, i) => row({ googleId: `people/c${i}`, name: `P${i}`, photoUrl: PHOTO }));
    const result = await importPeople(store, rows, { fetch, newId: (() => { let n = 0; return () => `photo-${n++}`; })() });
    expect(result).toMatchObject({ added: 7, photosMissed: 0 });
    expect(most).toBe(3);
  });

  it("never fetches a photo from anywhere but Google's photo host (review focus 1)", async () => {
    const store = new FakePeopleStore();
    const fetch = vi.fn(async () => image());
    await importPeople(store, [row({ photoUrl: "https://169.254.169.254/latest/meta-data" })], deps(fetch));
    expect(fetch).not.toHaveBeenCalled();
  });

  it("counts a person the database won't save as failed, and carries on", async () => {
    const store = new FakePeopleStore();
    const create = store.createPerson.bind(store);
    store.createPerson = async (p) => {
      if (p.name === "Broken") throw new Error("boom");
      return create(p);
    };
    const result = await importPeople(store, [row({ googleId: "people/c9", name: "Broken" }), row()], deps());
    expect(result).toMatchObject({ added: 1, skipped: 0, failed: 1 });
  });

  it("needs a signed-in buyer", async () => {
    const store = new FakePeopleStore();
    store.caller = null;
    expect(await importPeople(store, [row()], deps())).toEqual({ ok: false, error: "Your session ended. Sign in again." });
    expect(store.writes).toEqual([]);
  });
});

describe("a person's shipping address (ALL-81)", () => {
  const NOW = new Date("2026-11-03T15:00:00Z");
  const address = {
    firstName: "Mary", lastName: "Smith", line1: "12 Oak Lane", line2: "Apt 3", city: "Tampa", state: "FL", zip: "33602",
  };
  const ADDRESS_TEXT = ["Mary", "Smith", "12 Oak Lane", "Apt 3", "Tampa", "33602"];

  it("saves the address as a US address, checked now (AC-2, AC-4)", async () => {
    const { store, mine } = setup();
    expect(await saveAddress(store, mine, address, NOW)).toEqual({ ok: true });
    expect(store.addressRows.get(mine)).toEqual({ ...address, country: "US", checkedAt: "2026-11-03T15:00:00.000Z" });
  });

  it("re-places this person's address holds after a save, and a failure there never fails the save (ALL-32 AC-21)", async () => {
    const { store, mine, theirs } = setup();
    const placeHeld = vi.fn(async () => {});
    expect(await saveAddress(store, mine, address, NOW, { placeAddressHeld: placeHeld })).toEqual({ ok: true });
    expect(placeHeld).toHaveBeenCalledWith(ME, mine);

    const broken = vi.fn(async () => {
      throw new Error("Zinc down");
    });
    expect(await saveAddress(store, mine, address, NOW, { placeAddressHeld: broken })).toEqual({ ok: true });

    placeHeld.mockClear();
    await saveAddress(store, theirs, address, NOW, { placeAddressHeld: placeHeld });
    expect(placeHeld).not.toHaveBeenCalled();
  });

  describe("re-pricing the person's open ideas (AC-8, AC-17)", () => {
    it("re-prices once after a save, and once after a removal", async () => {
      const { store, mine } = setup();
      const repriceIdeas = vi.fn(async () => {});
      expect(await saveAddress(store, mine, address, NOW, { repriceIdeas })).toEqual({ ok: true });
      expect(repriceIdeas).toHaveBeenCalledTimes(1);
      expect(repriceIdeas).toHaveBeenCalledWith(ME, mine);

      repriceIdeas.mockClear();
      expect(await removeAddress(store, mine, { repriceIdeas })).toEqual({ ok: true });
      expect(repriceIdeas).toHaveBeenCalledTimes(1);
      expect(repriceIdeas).toHaveBeenCalledWith(ME, mine);
    });

    it("re-prices after the held gifts are tried, with both wired", async () => {
      const { store, mine } = setup();
      const calls: string[] = [];
      const placeAddressHeld = vi.fn(async () => void calls.push("place"));
      const repriceIdeas = vi.fn(async () => void calls.push("reprice"));
      expect(await saveAddress(store, mine, address, NOW, { placeAddressHeld, repriceIdeas })).toEqual({ ok: true });
      expect(calls).toEqual(["place", "reprice"]);
    });

    it.each([
      ["someone else's person", "theirs"],
      ["a made-up id", "not-a-uuid"],
      ["an address the list owner shares", "shared"],
    ])("doesn't re-price when the save is refused: %s", async (_label, which) => {
      const { store, mine, theirs } = setup();
      const id = which === "theirs" ? theirs : which === "shared" ? mine : which;
      if (which === "shared") store.shared.set(mine, { city: "Tampa", state: "FL" });
      const repriceIdeas = vi.fn(async () => {});
      expect((await saveAddress(store, id, address, NOW, { repriceIdeas })).ok).toBe(false);
      expect((await removeAddress(store, id, { repriceIdeas })).ok).toBe(false);
      expect(repriceIdeas).not.toHaveBeenCalled();
    });

    it("a re-price that throws leaves the save done and logs ids only", async () => {
      const { store, mine } = setup();
      const repriceIdeas = vi.fn(async () => {
        throw new Error("Tampa 33602 12 Oak Lane");
      });
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      expect(await saveAddress(store, mine, address, NOW, { repriceIdeas })).toEqual({ ok: true });
      expect(await removeAddress(store, mine, { repriceIdeas })).toEqual({ ok: true });
      const lines = [...error.mock.calls, ...log.mock.calls].map((c) => c.map(String).join(" "));
      error.mockRestore();
      log.mockRestore();
      const failed = lines.filter((l) => l.includes("person_address_reprice_failed"));
      expect(failed).toHaveLength(2);
      for (const l of failed) {
        expect(l).toContain(mine);
        expect(l).toContain(ME);
        for (const t of ADDRESS_TEXT) expect(l).not.toContain(t);
      }
    });
  });

  it("removes the address in one write (AC-6)", async () => {
    const { store, mine } = setup();
    await saveAddress(store, mine, address, NOW);
    expect(await removeAddress(store, mine)).toEqual({ ok: true });
    expect(store.addressRows.get(mine)).toBeNull();
    expect(store.writes.filter((w) => w.startsWith("saveAddress"))).toHaveLength(2);
  });

  it.each([
    ["someone else's person", "theirs"],
    ["a made-up id", "not-a-uuid"],
    ["a deleted person", "deleted"],
  ])("refuses %s and writes nothing (AC-13)", async (_label, which) => {
    const { store, mine, theirs } = setup();
    const id = which === "theirs" ? theirs : which === "deleted" ? mine : which;
    if (which === "deleted") store.deleted.add(mine);
    expect(await saveAddress(store, id, address, NOW)).toEqual({ ok: false, error: NOT_FOUND });
    expect(await removeAddress(store, id)).toEqual({ ok: false, error: NOT_FOUND });
    expect(store.writes.filter((w) => w.startsWith("saveAddress"))).toEqual([]);
  });

  it("won't change or remove an address the list owner shares (AC-12)", async () => {
    const { store, mine } = setup();
    store.shared.set(mine, { city: "Tampa", state: "FL" });
    expect(await saveAddress(store, mine, address, NOW)).toEqual({ ok: false, error: "Their address is kept by them." });
    expect(await removeAddress(store, mine)).toEqual({ ok: false, error: "Their address is kept by them." });
    expect(store.writes.filter((w) => w.startsWith("saveAddress"))).toEqual([]);
  });

  it("keeps the address out of the logs when a save fails (AC-14)", async () => {
    const { store, mine } = setup();
    store.failSaveAddress = true;
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await saveAddress(store, mine, address, NOW)).toEqual({ ok: false, error: "That couldn't be saved. Try again." });
    const logged = JSON.stringify([...error.mock.calls, ...log.mock.calls].map((c) => c.map(String)));
    error.mockRestore();
    log.mockRestore();
    expect(logged).toContain("person_address_failed");
    for (const t of ADDRESS_TEXT) expect(logged).not.toContain(t);
  });

  describe("on the person's page", () => {
    it("is none when nothing is stored", async () => {
      const { store, mine } = setup();
      expect((await getPerson(store, mine, TODAY))?.address).toEqual({ kind: "none" });
    });

    it("is none after a remove", async () => {
      const { store, mine } = setup();
      await saveAddress(store, mine, address, NOW);
      await removeAddress(store, mine);
      expect((await getPerson(store, mine, TODAY))?.address).toEqual({ kind: "none" });
    });

    it("is the buyer's own, complete, after a save", async () => {
      const { store, mine } = setup();
      await saveAddress(store, mine, address, NOW);
      expect((await getPerson(store, mine, TODAY))?.address).toEqual({ kind: "own", address, problems: {} });
    });

    it("marks what an imported address is missing (AC-10)", async () => {
      const { store, mine } = setup();
      store.addressRows.set(mine, {
        firstName: null, lastName: null, line1: "12 Oak Lane", line2: null, city: "Tampa", state: "Florida", zip: "33602",
        country: "US", checkedAt: null,
      });
      const detail = await getPerson(store, mine, TODAY);
      expect(detail?.address).toEqual({
        kind: "own",
        address: { firstName: null, lastName: null, line1: "12 Oak Lane", line2: null, city: "Tampa", state: "Florida", zip: "33602" },
        problems: { firstName: "Add their first name.", lastName: "Add their last name.", state: "Pick a state." },
      });
    });

    it("shows only the city and state of a shared address, even when the buyer saved one (AC-12)", async () => {
      const { store, mine } = setup();
      await saveAddress(store, mine, address, NOW);
      store.shared.set(mine, { city: "Orlando", state: "FL" });
      const detail = await getPerson(store, mine, TODAY);
      expect(detail?.address).toEqual({ kind: "shared", city: "Orlando", state: "FL" });
      expect(JSON.stringify(detail)).not.toContain("12 Oak Lane");
    });
  });
});
