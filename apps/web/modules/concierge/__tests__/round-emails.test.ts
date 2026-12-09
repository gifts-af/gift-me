import { describe, expect, it } from "vitest";
import { buildEmail, type EmailRound } from "../rounds/emails";
import type { RoundContext } from "../rounds/store";

// Building a round step's email apart from sending it (T129): the morning job builds each held
// step's email with this, then sends them as one.

const round: EmailRound = {
  id: "round-1",
  userId: "user-1",
  status: "awaiting_approval",
  shipByDeadline: "2027-03-10",
  late: false,
  attentionReason: null,
};

const ctx: RoundContext = {
  userId: "user-1",
  personId: "person-1",
  personName: "Jimmy",
  occasionKind: "christmas",
  occasionDate: "2027-12-25",
  shipByDeadline: "2027-03-10",
  askAddress: false,
  hasSharedAddress: false,
  openQuestions: 0,
  ideas: [
    { id: "idea-1", title: "Lego set", totalCents: 4900, overBudget: false, arriveBy: "2027-03-05", reason: "Builds sets.", store: "amazon", fromList: false },
  ],
  restored: null,
  hasFacts: true,
  hasListGifts: false,
  ideaRunsLeft: true,
  ideaRunsSpent: false,
  ranIdeas: true,
  ranSinceNoIdeas: false,
  waitingOnCredit: false,
  paid: true,
  ideaEngineOn: true,
  orders: [],
  hasCard: false,
  ideasPaused: false,
  personRemoved: false,
  closedEarly: false,
  dateChanged: false,
} as RoundContext;

describe("buildEmail", () => {
  it("buildEmail(reminder_1) is the reminder with the round's ideas and buy links", () => {
    const input = buildEmail("reminder_1", round, ctx, {});
    expect(input.kind).toBe("reminder");
    expect(input.roundId).toBe("round-1");
    expect(input.personId).toBeUndefined();
    const links = input.links as Record<string, { path?: string }>;
    expect(links.choose).toEqual({ path: "/rounds/round-1" });
    expect(links.buy0).toEqual({ path: "/rounds/round-1/buy?ideas=idea-1" });
  });

  it("buildEmail(skipped) for a plain skip has no held flag and an open_person link", () => {
    const input = buildEmail("skipped", { ...round, status: "awaiting_approval" }, ctx, {});
    expect(input.kind).toBe("skipped");
    expect(input.data).not.toHaveProperty("held");
    expect((input.links as Record<string, { action?: string }>).open.action).toBe("open_person");
  });

  it("buildEmail(no_ideas_again) sets again", () => {
    const input = buildEmail("no_ideas_again", { ...round, status: "generating" }, ctx, {});
    expect(input.kind).toBe("no_ideas");
    expect(input.data).toMatchObject({ personName: "Jimmy", again: true });
  });

  it("throws for a step no round step sends", () => {
    expect(() => buildEmail("ordered:o1", round, ctx, {})).toThrow(/tellOrdered/);
  });
});
