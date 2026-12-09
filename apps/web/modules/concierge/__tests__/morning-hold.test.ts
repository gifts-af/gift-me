import type { StepKey } from "@gifts-af/core";
import { describe, expect, it, vi } from "vitest";
import { runRoundMessage } from "../rounds/engine";
import type { QueuedJob, SendJobs } from "../rounds/fanout";
import { heldStep, holdItem, type HoldEmail } from "../rounds/morning";
import { FakeMorningStore } from "./fake-morning-store";
import { USER, at, captureLog, harness, named } from "./round-engine-fakes";

vi.mock("server-only", () => ({}));

// One email a morning (T129): a round job's reminders and plain skips wait for the morning job.
// The round's heads-up goes on 2027-02-11 from the tick; reminder 1 is due 2027-02-16.

captureLog();

const REMINDER_DAY = "2027-02-16";

async function setup(opts: { rounds?: number } = {}) {
  const h = harness();
  await h.runDays("2027-02-11", "2027-02-15");
  // A second round for the same buyer, at the same point.
  for (let i = 2; i <= (opts.rounds ?? 1); i++) {
    const first = h.store.rounds[0];
    const id = `${first.id}-${i}`;
    h.store.rounds.push({ ...first, id, history: [...first.history] });
    h.store.sends.set(id, new Set(h.store.sends.get(first.id)));
    h.store.ideas.set(id, h.store.ideas.get(first.id) ?? []);
  }
  h.store.settings.set("round_fanout_enabled", 1);
  h.store.settings.set("morning_email_enabled", 1);
  h.store.settings.set("morning_email_wait_minutes", 15);
  const morning = new FakeMorningStore(h.store);
  const jobs: QueuedJob[] = [];
  let queue: SendJobs = async (js) => (jobs.push(...js), { sent: js.length, failed: 0 });
  const now = at(REMINDER_DAY);
  const hold: HoldEmail = (item) =>
    holdItem(item, { morning, setting: (k) => h.store.setting(k), sendJobs: (js) => queue(js), now, testClock: false });
  const emailsBefore = h.emails.length;
  const run = (roundId: string, withHold = true) =>
    runRoundMessage({ kind: "round", roundId }, { ...h.deps(now), sendJobs: async () => ({ sent: 0, failed: 0 }), ...(withHold ? { hold } : {}) });
  return {
    h,
    morning,
    jobs,
    run,
    newEmails: () => h.emails.slice(emailsBefore),
    setQueue: (q: SendJobs) => {
      queue = q;
    },
  };
}

describe("heldStep", () => {
  const open = { status: "awaiting_approval" as const };
  it.each(["heads_up", "reminder_1", "reminder_2", "final_notice", "no_ideas", "no_ideas_again", "skipped"] as StepKey[])("holds %s", (step) => {
    expect(heldStep(step, open, {})).toBe(true);
  });
  it("never holds a partial skip, a needs_attention skip, the too-late email or money-path steps", () => {
    expect(heldStep("skipped", open, { partial: { cancelled: ["x"], onItsWay: [], coming: false } })).toBe(false);
    expect(heldStep("skipped", { status: "needs_attention" }, {})).toBe(false);
    for (const step of ["no_ideas_late", "held_cancelled", "hold:1", "ordered:o1", "heads_up@1"] as StepKey[]) {
      expect(heldStep(step, open, {}), step).toBe(false);
    }
  });
});

describe("holding a round step's email", () => {
  it("a round job's reminder is held: no email, key kept, one morning job keyed by its row (AC-5)", async () => {
    const { h, morning, jobs, run, newEmails } = await setup();
    const round = h.store.rounds[0];
    expect(await run(round.id)).toBe("advanced");
    expect(newEmails()).toEqual([]);
    expect(h.store.sends.get(round.id)?.has("reminder_1")).toBe(true);
    expect(morning.held()).toEqual([`${round.id}:reminder_1`]);
    const heldAt = morning.rows.get(`${round.id}|reminder_1`)!.heldAt!;
    expect(jobs).toEqual([
      { message: { kind: "morning", userId: USER }, idempotencyKey: `morning:${USER}:${round.id}:reminder_1:${Date.parse(heldAt)}`, delaySeconds: 900 },
    ]);
    expect(named("morning.held")).toEqual([expect.objectContaining({ round_id: round.id, user_id: USER, step: "reminder_1" })]);
  });

  it("two rounds' items for one buyer queue two jobs", async () => {
    const { h, jobs, run, newEmails } = await setup({ rounds: 2 });
    for (const r of h.store.rounds) await run(r.id);
    expect(newEmails()).toEqual([]);
    expect(jobs.map((j) => j.message)).toEqual([
      { kind: "morning", userId: USER },
      { kind: "morning", userId: USER },
    ]);
    expect(new Set(jobs.map((j) => j.idempotencyKey)).size).toBe(2);
  });

  it("queue refused: unheld, and the email goes now (AC-7)", async () => {
    const { h, morning, run, newEmails, setQueue } = await setup();
    setQueue(async () => ({ sent: 0, failed: 1 }));
    await run(h.store.rounds[0].id);
    expect(newEmails().map((e) => e.subject)).toEqual([expect.stringMatching(/^Reminder:/)]);
    expect(morning.held()).toEqual([]);
    expect(named("morning.queue_failed")).toHaveLength(1);
  });

  it("queue refused after a job claimed it: held, no second email", async () => {
    const { h, morning, run, newEmails, setQueue } = await setup();
    setQueue(async () => {
      await morning.claim(USER, "batch-1");
      return { sent: 0, failed: 1 };
    });
    await run(h.store.rounds[0].id);
    expect(newEmails()).toEqual([]);
    expect(morning.held()).toHaveLength(1);
  });

  it("morning_email_enabled = 0 sends now (AC-11)", async () => {
    const { h, jobs, run, newEmails } = await setup();
    h.store.settings.set("morning_email_enabled", 0);
    await run(h.store.rounds[0].id);
    expect(newEmails()).toHaveLength(1);
    expect(jobs).toEqual([]);
  });

  it("an unreadable setting sends now", async () => {
    const { h, jobs, run, newEmails } = await setup();
    h.store.settings.delete("morning_email_wait_minutes");
    await run(h.store.rounds[0].id);
    expect(newEmails()).toHaveLength(1);
    expect(jobs).toEqual([]);
  });

  it("a hold that throws sends now", async () => {
    const { h, morning, run, newEmails } = await setup();
    morning.hold = async () => {
      throw new Error("db down");
    };
    await run(h.store.rounds[0].id);
    expect(newEmails()).toHaveLength(1);
    expect(named("morning.hold_failed")).toHaveLength(1);
  });

  it("without hold (inline tick, advanceRound) every email goes now (AC-11)", async () => {
    const { h, jobs, run, newEmails } = await setup();
    await run(h.store.rounds[0].id, false);
    expect(newEmails()).toHaveLength(1);
    expect(jobs).toEqual([]);
  });
});
