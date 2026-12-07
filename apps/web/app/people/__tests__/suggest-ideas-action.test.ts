import { beforeEach, describe, expect, it, vi } from "vitest";
import { IDEA_RUN_OFF } from "@gifts-af/core";
import { IDEA_MESSAGES, NO_FACTS } from "../[id]/ideas/messages";

// suggestIdeasAction (ALL-27): who may run, the run's time limit, and the words for
// each outcome. A run that starts goes on after the action returns (next/server's after), so
// the buyer can leave the page. runIdeas is faked; the real run is in e2e/suggest-ideas.spec.ts.

const runIdeas = vi.hoisted(() => vi.fn());
const getPerson = vi.hoisted(() => vi.fn());
const onDemandIdeaDeps = vi.hoisted(() => vi.fn());
const revalidatePath = vi.hoisted(() => vi.fn());
const after = vi.hoisted(() => vi.fn());
const claims = vi.hoisted(() => ({ sub: "u1" as string | undefined }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/server", () => ({ after }));
vi.mock("@/lib/today", () => ({ todayForRequest: async () => "2026-11-01" }));
vi.mock("@/lib/wiring", () => ({ placeAddressHeld: async () => {}, onDemandIdeaDeps }));
vi.mock("@/lib/app-settings", () => ({
  appSettingInt: async (key: string) =>
    ({ idea_ai_timeout_ms: 60000, idea_zinc_timeout_ms: 15000, idea_list_lookups_max: 10, zinc_requests_per_second: 10, idea_ondemand_runs_per_day: 4 })[key],
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getClaims: async () => ({ data: claims.sub ? { claims: { sub: claims.sub } } : null }) } }),
}));
vi.mock("@/modules/concierge", async () => {
  const rules = await vi.importActual<typeof import("@/modules/concierge/profile/rules")>("@/modules/concierge/profile/rules");
  return { runIdeas, getPerson, isId: rules.isId };
});

import { suggestIdeasAction } from "../actions";

const ID = "6f1c2b9e-4a7d-4c3e-9b1a-2d5e8f0a1b2c";
const DEPS = { fake: "deps" };

describe("suggestIdeasAction", () => {
  beforeEach(() => {
    claims.sub = "u1";
    runIdeas.mockReset();
    getPerson.mockReset().mockResolvedValue({ id: ID, name: "Dad" });
    onDemandIdeaDeps.mockReset().mockResolvedValue(DEPS);
    revalidatePath.mockClear();
    after.mockReset();
  });

  /** A run that starts, then waits to be ended with `end`. */
  function startedRun() {
    let end!: (o: unknown) => void;
    runIdeas.mockImplementation(
      (_req, deps: { started?: (runId: string) => void }) =>
        new Promise((resolve) => {
          end = resolve;
          deps.started?.("run-1");
        }),
    );
    return (o: unknown) => end(o);
  }

  it("AC-1: returns as soon as the run has started, and the run goes on after the response", async () => {
    const end = startedRun();
    expect(await suggestIdeasAction(ID)).toEqual({ ok: true });
    // The page re-reads, so it shows the run going on.
    expect(revalidatePath).toHaveBeenCalledWith(`/people/${ID}/ideas`);
    expect(revalidatePath).toHaveBeenCalledWith(`/people/${ID}`);
    // after() keeps the function alive until the run ends (AC-2).
    expect(after).toHaveBeenCalledTimes(1);
    let settled = false;
    const kept = Promise.resolve(after.mock.calls[0][0]()).then(() => (settled = true));
    await new Promise((r) => setTimeout(r, 0));
    expect(settled).toBe(false);
    end({ status: "saved", count: 3 });
    await kept;
    expect(settled).toBe(true);
  });

  it("a run that throws after it started is logged, not left unhandled", async () => {
    let fail!: (e: unknown) => void;
    runIdeas.mockImplementation(
      (_req, deps: { started?: (runId: string) => void }) =>
        new Promise((_resolve, reject) => {
          fail = reject;
          deps.started?.("run-1");
        }),
    );
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await suggestIdeasAction(ID)).toEqual({ ok: true });
    fail(new Error("db down"));
    await after.mock.calls[0][0]();
    const events = log.mock.calls.map((c) => JSON.parse(String(c[0])) as Record<string, unknown>);
    expect(events).toEqual([expect.objectContaining({ event: "ideas.background_failed", user_id: "u1", person_id: ID })]);
    log.mockRestore();
  });

  it("runs on demand for the signed-in buyer, inside the run's worst-case time, and refreshes", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    startedRun();
    expect(await suggestIdeasAction(ID)).toEqual({ ok: true });
    expect(getPerson).toHaveBeenCalledWith(ID, "2026-11-01");
    expect(onDemandIdeaDeps).toHaveBeenCalledWith("2026-11-01");
    const [req, deps] = runIdeas.mock.calls[0];
    expect(req).toMatchObject({ userId: "u1", personId: ID, roundId: null });
    expect(req.signal).toBeInstanceOf(AbortSignal);
    expect(deps).toEqual({ ...DEPS, started: expect.any(Function) });
    // 2 × 60s + 3 × 15s (Amazon's search, Walmart's, then offers), plus the list pass (its start window: 10 lookups at 10 a second and 2 × 15s
    // for batches, then 2 × 15s for a rejected details lookup and its store check) and the photos (15s).
    expect(timeout).toHaveBeenCalledWith(241000);
    expect(revalidatePath).toHaveBeenCalledWith(`/people/${ID}/ideas`);
    expect(revalidatePath).toHaveBeenCalledWith(`/people/${ID}`);
    timeout.mockRestore();
  });

  it("a run that throws before it started is said and logged once, by the action", async () => {
    runIdeas.mockRejectedValue(new Error("db down"));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await suggestIdeasAction(ID)).toEqual({ ok: false, error: IDEA_MESSAGES.failed });
    await after.mock.calls[0][0]();
    const events = log.mock.calls.map((c) => (JSON.parse(String(c[0])) as { event: string }).event);
    expect(events).toEqual(["ideas.action_failed"]);
    log.mockRestore();
  });

  // Ended before it started (a refusal, no facts, off), or so fast it ended first: said at once.
  it.each([
    [{ status: "none" }, IDEA_MESSAGES.none],
    [{ status: "no_facts" }, NO_FACTS],
    [{ status: "refused", reason: "busy" }, IDEA_MESSAGES.busy],
    [{ status: "off" }, IDEA_MESSAGES.off],
    [{ status: "failed" }, IDEA_MESSAGES.failed],
    [{ status: "deadline" }, IDEA_MESSAGES.failed],
    [{ status: "cost_cap" }, IDEA_MESSAGES.failed],
    [{ status: "refused", reason: "not_paid" }, IDEA_RUN_OFF],
    [{ status: "refused", reason: "not_found" }, IDEA_MESSAGES.notFound],
    // The account's count comes from idea_ondemand_runs_per_day (4 here), never a literal (T23).
    [{ status: "refused", reason: "ondemand_limit" }, "You've asked for ideas 4 times today. Try again tomorrow."],
    [{ status: "refused", reason: "ondemand_total_limit" }, "We've hit today's limit for new ideas. Try again tomorrow."],
  ])("says what happened: %j", async (outcome, error) => {
    runIdeas.mockResolvedValue(outcome);
    expect(await suggestIdeasAction(ID)).toEqual({ ok: false, error });
  });

  it("an on-demand no_credit run shows the failed message", async () => {
    runIdeas.mockResolvedValue({ status: "no_credit" });
    expect(await suggestIdeasAction(ID)).toEqual({ ok: false, error: IDEA_MESSAGES.failed });
  });

  it("runs nothing for a person who isn't on the buyer's list", async () => {
    getPerson.mockResolvedValue(null);
    expect(await suggestIdeasAction(ID)).toEqual({ ok: false, error: IDEA_MESSAGES.notFound });
    expect(await suggestIdeasAction("not-an-id")).toEqual({ ok: false, error: IDEA_MESSAGES.notFound });
    claims.sub = undefined;
    expect(await suggestIdeasAction(ID)).toEqual({ ok: false, error: IDEA_MESSAGES.notFound });
    expect(runIdeas).not.toHaveBeenCalled();
  });

  it("fails without running when the vendors aren't set up here", async () => {
    onDemandIdeaDeps.mockResolvedValue(null);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await suggestIdeasAction(ID)).toEqual({ ok: false, error: IDEA_MESSAGES.failed });
    expect(runIdeas).not.toHaveBeenCalled();
    const events = log.mock.calls.map((c) => JSON.parse(String(c[0])) as Record<string, unknown>);
    expect(events).toEqual([expect.objectContaining({ event: "ideas.not_configured", user_id: "u1", person_id: ID })]);
    log.mockRestore();
  });
});
