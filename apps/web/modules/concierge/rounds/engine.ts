import { nextAction, roundToCreate, toldBefore, type ScheduleSettings } from "@gifts-af/core";
import { errorFields, logEvent } from "@/lib/log";
import type { IdeaOutcome } from "../ideas/run";
import type { NotifyDeps } from "../notify/notify";
import { planJobs, retryJob, type BuyerMessage, type RoundMessage, type SendJobs } from "./fanout";
import type { ClaimedRound, RoundStore } from "./store";
import type { HoldEmail } from "./morning";
import { retryDeliveredEmails } from "../tracking/delivered";
import { runHeld, retryOrderedEmails, tellOwnerOfRejection, tellOwnersOfRejections } from "./money-path";
import { LeaseLost } from "./lease-lost";
import { dayOf, endedByMove, releaseQuietly, view, sendHeadsUp, ideaPass, isNoIdeas, type IdeaTurn, moveToGenerating, restoreIdeas, sendStep, sendTooLate, trySend, finishStep } from "./steps";

// The round engine (ALL-28, design §5.1). The daily tick creates rounds that
// are due, then claims each due round with a lease and runs its next step:
// one email, a status move, and the day to look again. What to do is decided
// in packages/core (round-plan.ts); this file only carries it out.
//
// One step, in order: record the send → notify → (on a clean refusal: forget
// the send and fail; the deadline skip finishes anyway) → finish. A step that dies after recording keeps the
// record, so a retry never sends the same email twice (AC-11). A step that
// fails leaves its lease to expire and is retried by the next tick (AC-12).
//
// Money-path rounds (needs_attention, ALL-32) never use finish: their status
// belongs to reconcile_round, which every money-path SQL function calls. The
// engine sends the hold and failure emails, retries placing, closes the round
// at its deadline through cancel_held, and gives the lease back with
// release_round (plan, "How reconcile_round decides").
//
// Gift ideas (ALL-27, design §5.1 "Long steps"): a round whose next step is an idea run keeps
// its lease while the tick finishes everything else, money path first. Then the idea pass runs
// the rounds nearest their deadline, idea_rounds_per_tick at most, and only while the run's
// worst case still fits before tick_deadline_ms. The rest are released for the next tick.
// The deadline bounds only the idea pass: it never releases a held or other money round.


export type GenerateIdeas = (
  round: { id: string; userId: string; personId: string },
  signal: AbortSignal,
) => Promise<IdeaOutcome>;

/** The buying side, bound by the caller from the Zinc wiring; null where Zinc is off (E3). */
export type EngineZinc = {
  /**
   * placeRound with the round's lease held; it never writes round status. `deadlineMs` (on the
   * engine's clock) is the run's one placing budget (zinc_place_budget_ms): no POST starts after it.
   */
  placeRound: (roundId: string, lock: Date, deadlineMs: number, opts?: { address?: boolean }) => Promise<unknown>;
  /** Settles orders left placing (sweepStalePlacing); runs first on each tick. */
  sweep: () => Promise<unknown>;
};

/** What a round's ordinary steps need. No placing side: those steps never place a gift. EngineDeps fits it. */
export type StepDeps = {
  store: RoundStore;
  notify: NotifyDeps;
  now: Date;
  generateIdeas: GenerateIdeas;
  clock?: () => number;
  /** Holds a reminder or plain skip for the morning email (T129); only a round job passes it. */
  hold?: HoldEmail;
};

export type EngineDeps = {
  store: RoundStore;
  notify: NotifyDeps;
  now: Date;
  generateIdeas: GenerateIdeas;
  zinc: EngineZinc | null;
  /** Milliseconds, for the placing budget and the tick's deadline; Date.now when left out. */
  clock?: () => number;
  /** The daily clear-out of unfiled emailed notes (ALL-31), bound by the caller (E3). */
  clearUnfiledNotes?: () => Promise<{ cleared: number; imagesRemoved: number }>;
  /** Deletes emailed buttons long past expiry and returns how many, bound by the caller (E3). */
  pruneActionLinks?: () => Promise<number>;
  /** Blanks tracking numbers on old orders and returns how many, bound by the caller (E3). */
  pruneTrackingNumbers?: () => Promise<number>;
  /** The shipped emails: one per round listing every gift shipped and untold, bound by the caller (T121, T122). */
  shippedEmails?: () => Promise<{ sent: number }>;
  /** The daily tracking news (ALL-33): late, back-on-time and late store-cancel news, one email per buyer. */
  trackingNews?: () => Promise<{ sent: number }>;
  /** Closes answered rounds and asks how the gifts went over (runReactions), bound by the caller. */
  reactions?: () => Promise<{ closed: number; asked: number }>;
  /** How many round emails have waited longer than morning_email_stuck_minutes (T129); 0 when the alert is off. Bound by the caller. */
  morningStuck?: () => Promise<number>;
  /** Queues due rounds for their own function calls (ALL-125); the tick runs them itself without it. */
  sendJobs?: SendJobs;
  /** A test clock: queued messages carry the tick's `now`. */
  testClock?: boolean;
};

/** `failed` includes `fanoutFailed`, the fan-out's sends that failed, set only when it fanned out. */
export type TickSummary = { enabled: boolean; created: number; advanced: number; failed: number; fanoutFailed?: number };

/** "off": the engine is switched off (`round_engine_enabled`), so nothing was touched. */
export type AdvanceResult = "advanced" | "busy" | "failed" | "off";


async function engineOn(store: RoundStore): Promise<boolean> {
  return (await store.setting("round_engine_enabled")) === 1;
}

export async function runTick(deps: EngineDeps): Promise<TickSummary> {
  const { store, now } = deps;
  const clock = deps.clock ?? Date.now;
  const startedMs = clock();
  // The money path runs whatever round_engine_enabled says (owner): the sweep, the "ordered"
  // retry and the rounds that need attention. The switch stops round creation, ideas and the
  // approval reminders; ordering itself has its own switch (zinc_ordering_enabled).
  const on = await engineOn(store);

  // Orders left placing are settled first, so their rounds below see the outcome.
  if (deps.zinc) {
    try {
      await deps.zinc.sweep();
    } catch (err) {
      logEvent("order.sweep_run_failed", { ...errorFields(err) });
    }
  }
  // "Ordered" emails the service refused before (or orders settled by hand) go out now.
  try {
    await retryOrderedEmails(deps);
  } catch (err) {
    logEvent("order.ordered_retry_failed", { ...errorFields(err) });
  }
  // Delivered emails the service refused before go out now (ALL-33), on their own so a failure
  // can't stop the tick.
  try {
    await retryDeliveredEmails(deps);
  } catch (err) {
    logEvent("tracking.delivered_retry_failed", { ...errorFields(err), alert: true });
  }

  // Emailed notes nobody filed are cleared, and old dedupe rows pruned. Housekeeping, so it runs
  // whatever round_engine_enabled says, and its failure never stops the tick.
  if (deps.clearUnfiledNotes) {
    try {
      const result = await deps.clearUnfiledNotes();
      if (result.cleared > 0) logEvent("inbound.notes_cleared", { ...result });
    } catch (err) {
      logEvent("inbound.notes_clear_failed", { ...errorFields(err) });
    }
  }

  // Spent emailed buttons are deleted. Housekeeping too, on its own so it can't fail the clear-out
  // above or the tick; action_link_prune_days at 0 turns it off.
  if (deps.pruneActionLinks) {
    try {
      const deleted = await deps.pruneActionLinks();
      logEvent("housekeeping.action_links_pruned", { deleted });
    } catch (err) {
      logEvent("housekeeping.action_links_prune_failed", { ...errorFields(err) });
    }
  }

  // Tracking numbers on old orders are blanked, so we don't keep them longer than they help
  // (T42). Its own step: tracking_prune_days at 0 turns it off, and a failure can't stop the tick.
  if (deps.pruneTrackingNumbers) {
    try {
      const cleared = await deps.pruneTrackingNumbers();
      logEvent("housekeeping.tracking_pruned", { cleared });
    } catch (err) {
      logEvent("housekeeping.tracking_prune_failed", { ...errorFields(err) });
    }
  }

  // A shipped gift is told from here too, like the news below (T121): on its own so it can't fail
  // the tick, whatever round_engine_enabled says (its switch is shipped_email_enabled).
  if (deps.shippedEmails) {
    try {
      const { sent } = await deps.shippedEmails();
      logEvent("tracking.shipped_run", { sent });
    } catch (err) {
      logEvent("tracking.shipped_run_failed", { ...errorFields(err), alert: true });
    }
  }

  // The tracking news is told only from here (owner, 2026-11-23), on its own so it can't fail the
  // tick. It runs whatever round_engine_enabled says: store cancels are always told, and the late
  // check has its own switch (late_check_enabled).
  if (deps.trackingNews) {
    try {
      const { sent } = await deps.trackingNews();
      logEvent("tracking.news_run", { sent });
    } catch (err) {
      logEvent("tracking.news_run_failed", { ...errorFields(err), alert: true });
    }
  }

  // Rounds whose gifts are answered close, and buyers are asked how the gifts went over: on its own
  // so it can't fail the tick, and whatever round_engine_enabled says (its switch is reactions_enabled).
  if (deps.reactions) {
    try {
      logEvent("reactions.run", { ...(await deps.reactions()) });
    } catch (err) {
      logEvent("reactions.run_failed", { ...errorFields(err), alert: true });
    }
  }

  // Round emails waiting for the morning email too long (T129): its job never ran or couldn't
  // finish. On its own, so a failure can't stop the tick (design/operations.md > Alerts).
  if (deps.morningStuck) {
    try {
      const count = await deps.morningStuck();
      if (count > 0) logEvent("morning.stuck", { count, alert: true });
    } catch (err) {
      logEvent("morning.stuck_check_failed", { ...errorFields(err) });
    }
  }

  // Fan-out (ALL-125): with the switch on, due rounds go to the queue and jobs run them. An
  // unreadable switch means off.
  let fanout = false;
  // Without sendJobs the switch isn't read, so callers that don't fan out run exactly as before.
  if (deps.sendJobs) {
    try {
      fanout = (await store.setting("round_fanout_enabled")) === 1;
    } catch {
      logEvent("round_fanout_setting_unreadable", {});
    }
  }
  // `deps.sendJobs` again only so TypeScript knows it's set.
  if (fanout && deps.sendJobs) {
    const { created, failed: createFailed } = on ? await createDueRounds(deps, await store.scheduleSettings()) : { created: 0, failed: 0 };
    await tellOwnersOfRejections(deps);
    const due = await store.dueRounds(now);
    const result = await deps.sendJobs(planJobs(due, on, now, deps.testClock ?? false));
    logEvent("round_fanout", { enabled: on, due: due.length, sent: result.sent, failed: result.failed });
    if (result.failed > 0) logEvent("round_fanout_send_failed", { count: result.failed, alert: true });
    const summary = { enabled: on, created, advanced: 0, failed: createFailed + result.failed, fanoutFailed: result.failed };
    logEvent("round_tick", summary);
    return summary;
  }

  const s = await store.scheduleSettings();
  // One placing budget for the whole tick, shared by every round it places (zinc_place_budget_ms).
  const placeBy = await placeDeadline(deps);
  if (!on) {
    let advanced = 0;
    let failed = 0;
    for (const round of await store.claimDueMoney(now)) {
      const result = await advanceClaimed(round, deps, s, false, placeBy);
      if (result === "failed") failed++;
      else advanced++;
      // Money rounds never need ideas; if one ever did, its lease goes back rather than being held.
      if (typeof result === "object") await releaseQuietly(result.generate, deps);
    }
    await tellOwnersOfRejections(deps);
    const summary = { enabled: false, created: 0, advanced, failed };
    logEvent("round_tick", summary);
    return summary;
  }
  const { created, failed: createFailed } = await createDueRounds(deps, s);

  // One after another, each on its own: one failing round can't stop the rest.
  // `failed` counts occasions that couldn't be created and rounds that failed.
  // claim_due_rounds hands back held rounds first, earliest deadline first (AC-21).
  let advanced = 0;
  let failed = createFailed;
  const ideaTurns: ClaimedRound[] = [];
  // No deadline here: held gifts and every other step run as they always have (controller ruling).
  for (const round of await store.claimDue(now)) {
    const result = await advanceClaimed(round, deps, s, false, placeBy);
    if (result === "advanced") advanced++;
    else if (result === "failed") failed++;
    else ideaTurns.push(result.generate);
  }
  await tellOwnersOfRejections(deps);

  // Last, so a slow AI or Zinc call can't hold up the money path or the emails above.
  // tick_deadline_ms bounds only this pass: no run starts past it, and each run's signal ends at it.
  // Unreadable, the idea pass is skipped (its rounds are released for the next tick).
  let tickDeadline: number | null = null;
  try {
    tickDeadline = startedMs + (await store.setting("tick_deadline_ms"));
  } catch (err) {
    logEvent("round_tick_deadline_unreadable", { ...errorFields(err) });
  }
  if (tickDeadline === null) {
    for (const round of ideaTurns) await releaseQuietly(round, deps);
  } else {
    const turns = await ideaPass(ideaTurns, deps, s, tickDeadline);
    advanced += turns.filter((t) => t.result === "advanced").length;
    failed += turns.filter((t) => t.result === "failed").length;
  }

  const summary = { enabled: true, created, advanced, failed };
  logEvent("round_tick", summary);
  return summary;
}

/**
 * What one queue job came to. "off": the fan-out switch (or, for a round message, the
 * engine) is off. "busy": nothing was run, because another run holds the round, it's no longer
 * due, a date change ended it, or it belongs to the other kind of message now. "waiting": a round
 * whose idea run was refused busy or at the daily limit, was off, found no AI credit or didn't
 * start; no step finished and the round stays due.
 */
export type JobResult = "off" | "busy" | "advanced" | "waiting" | "failed";

/**
 * Runs one round message: the round's step, and its idea run when that's the step, then the
 * follow-up when that run was refused busy. Its deps can't place a gift.
 */
export async function runRoundMessage(message: RoundMessage, deps: StepDeps & { sendJobs: SendJobs }): Promise<JobResult> {
  const jobStartMs = (deps.clock ?? Date.now)();
  const outcome = await runJob(message, deps, (progress) => roundJob(message.roundId, deps, jobStartMs, progress));
  await sendRetry(message, outcome, deps);
  return outcome.result;
}

/**
 * The person has another idea run under way, so the round's turn comes again today: one delayed
 * message, up to idea_busy_retries_max. Only once the round was given back, as the message has to
 * claim it. Never throws: a round with no follow-up is still due for the next tick.
 */
async function sendRetry(message: RoundMessage, outcome: JobOutcome, deps: StepDeps & { sendJobs: SendJobs }): Promise<void> {
  const { turn } = outcome;
  if (turn?.result !== "waiting" || turn.ideas !== "refused:busy" || turn.release !== "released") return;
  const notSent = (reason: "settings" | "send_failed") =>
    logEvent("round_retry_not_sent", { round_id: message.roundId, user_id: turn.userId, reason });
  let delaySeconds: number;
  let retriesMax: number;
  try {
    [delaySeconds, retriesMax] = await Promise.all([deps.store.setting("idea_busy_retry_seconds"), deps.store.setting("idea_busy_retries_max")]);
  } catch {
    return notSent("settings");
  }
  if (delaySeconds <= 0 || (message.retry ?? 0) >= retriesMax) return;
  try {
    const { failed } = await deps.sendJobs([retryJob(message, dayOf(deps.now), delaySeconds)]);
    if (failed > 0) notSent("send_failed");
  } catch {
    notSent("send_failed");
  }
}

/** Runs one buyer message: the buyer's held gifts. */
export async function runBuyerMessage(message: BuyerMessage, deps: EngineDeps): Promise<JobResult> {
  return (await runJob(message, deps, (progress) => buyerJob(message.roundIds, deps, progress))).result;
}

/**
 * What both kinds of message share. Every round is claimed first (claim_round), so a step never
 * runs twice at once and placing never runs on a round someone else holds. Throws only when it
 * fails before claiming any round (a setting it reads first, the fan-out switch among them,
 * couldn't be read): no lease is held, so handleJob rethrows and the queue redelivers, which a
 * deadline-day held gift can't wait a day for. A failure once a round is claimed is logged and
 * comes back as "failed": the lease stands, and the next tick (and round_stuck) picks the round up.
 */
async function runJob(
  message: RoundMessage | BuyerMessage,
  { store }: StepDeps,
  job: (progress: JobProgress) => Promise<JobOutcome>,
): Promise<JobOutcome> {
  const id: Record<string, string> = message.kind === "round" ? { round_id: message.roundId } : { user_id: message.userId };
  const progress: JobProgress = { claimed: false };
  let outcome: JobOutcome;
  try {
    if ((await store.setting("round_fanout_enabled")) !== 1) outcome = { result: "off", rounds: 0 };
    else outcome = await job(progress);
  } catch (err) {
    // Before any claim, handleJob logs it (with the alert) as it rethrows.
    if (!progress.claimed) throw err;
    logEvent("round_job", { ...errorFields(err), kind: message.kind, result: "failed", ...id, rounds: 0 });
    return { result: "failed", rounds: 0 };
  }
  const { result, rounds, turn } = outcome;
  logEvent("round_job", { kind: message.kind, result, ...id, rounds, ...(turn?.ideas === undefined ? {} : { ideas: turn.ideas }) });
  return outcome;
}

/** `turn` is the idea turn, when a round message's job had one; its `userId` is the round's. */
type JobOutcome = { result: JobResult; rounds: number; turn?: IdeaTurn & { userId: string } };
/** Set once the job holds a round's lease: from then on a failure is acknowledged, not redelivered. */
type JobProgress = { claimed: boolean };

/** A round message: the round's step, and its idea run when that's the step (one run, no per-tick cap). */
async function roundJob(roundId: string, deps: StepDeps, jobStartMs: number, progress: JobProgress): Promise<JobOutcome> {
  const { store } = deps;
  if (!(await engineOn(store))) return { result: "off", rounds: 0 };
  // Before the claim, so a failed read never leaves a lease held for round_lock_minutes.
  const s = await store.scheduleSettings();
  const round = await store.claim(roundId, deps.now);
  if (!round) return { result: "busy", rounds: 0 };
  progress.claimed = true;
  if (round.status === "needs_attention") {
    // It became a money round after the tick read it: the next tick's buyer message takes it.
    await releaseQuietly(round, deps);
    return { result: "busy", rounds: 0 };
  }
  const step = await guardedStep(round, deps, () => runStep(round, deps, s));
  if (step === "advanced") return { result: "advanced", rounds: 1 };
  if (step === "failed") return { result: "failed", rounds: 0 };
  let deadlineMs: number;
  try {
    deadlineMs = await store.setting("tick_deadline_ms");
  } catch (err) {
    // As on the tick: no run without a deadline; the round stays due.
    logEvent("round_tick_deadline_unreadable", { ...errorFields(err) });
    await releaseQuietly(step.generate, deps);
    return { result: "failed", rounds: 0 };
  }
  // One round in, so one turn out.
  const [turn] = await ideaPass([step.generate], deps, s, jobStartMs + deadlineMs, 1);
  return { result: turn!.result, rounds: turn!.result === "advanced" ? 1 : 0, turn: { ...turn!, userId: round.userId } };
}

/**
 * A buyer message: each of the buyer's held rounds in order, with one placing budget for the
 * message. Runs whatever round_engine_enabled says, like the money path on the tick.
 */
async function buyerJob(roundIds: string[], deps: EngineDeps, progress: JobProgress): Promise<JobOutcome> {
  const { store } = deps;
  // Unreadable, the job throws before any claim, and the queue redelivers it.
  const on = await engineOn(store);
  const s = await store.scheduleSettings();
  const placeBy = await placeDeadline(deps);
  let advanced = 0;
  let failed = 0;
  const claimedIds: string[] = [];
  for (const roundId of roundIds) {
    let round: ClaimedRound | null;
    try {
      round = await store.claim(roundId, deps.now);
    } catch (err) {
      // Nothing claimed yet: no lease is held, so let the queue redeliver (and alert).
      if (!progress.claimed) throw err;
      logEvent("round_failed", { round_id: roundId, ...errorFields(err) });
      failed++;
      continue;
    }
    // Approved, skipped or otherwise moved on since the tick, or someone else holds it.
    if (!round) continue;
    progress.claimed = true;
    if (round.status !== "needs_attention" && !on) {
      // It left the money path, and the engine is off: nothing of its runs now.
      await releaseQuietly(round, deps);
      continue;
    }
    const step = await advanceClaimed(round, deps, s, false, placeBy);
    if (step === "advanced") advanced++;
    else if (step === "failed") failed++;
    // An idea run belongs to a round message: the next tick sends one.
    else await releaseQuietly(step.generate, deps);
    claimedIds.push(roundId);
  }
  // A store that refused a shared address while placing: its owner hears now, as on the inline
  // tick, not at tomorrow's tick (a deadline-day close doesn't tell them itself).
  if (claimedIds.length > 0) {
    try {
      const rejected = new Set(await store.roundsWithRejectedAddresses());
      for (const id of claimedIds) if (rejected.has(id)) await tellOwnerOfRejection(id, deps);
    } catch (err) {
      logEvent("order.shared_address_notice_failed", { ...errorFields(err), alert: true });
    }
  }
  const result: JobResult = failed > 0 ? "failed" : advanced > 0 ? "advanced" : "busy";
  return { result, rounds: advanced };
}

/**
 * Moves one round on now, if it's due and no one else holds it (AC-10). `justPlaced`: the
 * caller (approval, a webhook, the sweep, placing held gifts) has just tried placing it, so
 * the engine only tells the buyer, and claims it whatever its next_action_at (claimNow):
 * reconcile_round set that from the database's clock, after the caller's `now` was taken.
 */
export async function advanceRound(
  roundId: string,
  deps: EngineDeps,
  opts: { justPlaced?: boolean } = {},
): Promise<AdvanceResult> {
  // A just-placed round is on the money path, which runs with the engine off too (owner).
  if (!opts.justPlaced && !(await engineOn(deps.store))) return "off";
  const round = opts.justPlaced ? await deps.store.claimNow(roundId, deps.now) : await deps.store.claim(roundId, deps.now);
  if (!round) return "busy";
  if (opts.justPlaced && round.status !== "needs_attention") {
    // Nothing to tell (claimNow also takes rounds awaiting approval): give the lease back.
    if (!(await deps.store.release(round.id, round.lockedUntil))) {
      const lost = new LeaseLost();
      if (!(await endedByMove(lost, round, deps))) throw lost;
    }
    return "busy";
  }
  const s = await deps.store.scheduleSettings();
  const placeBy = opts.justPlaced ? 0 : await placeDeadline(deps);
  const result = await advanceClaimed(round, deps, s, opts.justPlaced ?? false, placeBy);
  if (typeof result === "string") return result;
  // Idea runs belong to the tick, which has the time for them: the next one picks this up.
  try {
    const next = result.generate;
    if (!(await deps.store.finish(next.id, next.lockedUntil, { status: next.status, nextActionAt: deps.now }))) {
      throw new LeaseLost();
    }
    logEvent("round_step", { round_id: next.id, user_id: next.userId, status: next.status, next_status: next.status, step: "generate_later" });
    return "advanced";
  } catch (err) {
    if (await endedByMove(err, round, deps)) return "advanced";
    logEvent("round_failed", { round_id: round.id, user_id: round.userId, status: round.status, ...errorFields(err) });
    return "failed";
  }
}

/** When placing must stop: now plus zinc_place_budget_ms on the engine's clock (0 with Zinc off). */
async function placeDeadline(deps: EngineDeps): Promise<number> {
  if (!deps.zinc) return 0;
  return (deps.clock ?? Date.now)() + (await deps.store.setting("zinc_place_budget_ms"));
}

async function createDueRounds(
  { store, now }: EngineDeps,
  s: ScheduleSettings,
): Promise<{ created: number; failed: number }> {
  const today = dayOf(now);
  let created = 0;
  let failed = 0;
  for (const c of await store.candidates(today)) {
    // Each occasion on its own: one bad one can't stop the tick.
    try {
      const plan = roundToCreate(c.rule, today, s);
      if (!plan) continue;
      // The unique (person, occasion, year) key makes a repeat a no-op (AC-4).
      const inserted = await store.insertRound({
        userId: c.userId,
        personId: c.personId,
        occasionId: c.occasionId,
        occasionYear: plan.occasionYear,
        occasionDate: plan.occasionDate,
        shipByDeadline: plan.shipByDeadline,
        budgetCents: c.budgetCents,
        late: plan.late,
        nextActionAt: now,
      });
      if (inserted) created++;
    } catch {
      failed++;
      logEvent("round_create_failed", { occasion_id: c.occasionId, person_id: c.personId, user_id: c.userId });
    }
  }
  return { created, failed };
}

/** What a claimed round's step came to: done, failed, or an idea run for the idea pass (lease kept). */
type StepResult = "advanced" | "failed" | { generate: ClaimedRound };

/** Runs a claimed round's step, a money round's included. Never throws. */
async function advanceClaimed(
  round: ClaimedRound,
  deps: EngineDeps,
  s: ScheduleSettings,
  justPlaced: boolean,
  placeBy: number,
): Promise<StepResult> {
  return guardedStep(round, deps, () =>
    round.status === "needs_attention" ? runHeld(round, deps, s, justPlaced, placeBy) : runStep(round, deps, s),
  );
}

/** The stuck check, the step, and what a failure comes to, for every claimed round. Never throws. */
async function guardedStep(
  round: ClaimedRound,
  deps: StepDeps,
  step: () => Promise<ClaimedRound | void>,
): Promise<StepResult> {
  const ids = { round_id: round.id, user_id: round.userId, status: round.status, attempts: round.attempts };
  try {
    // `attempts` counts this claim, so above the limit means that many claims
    // already ended without finishing (a throw or a killed process). Log it for
    // the owner and still try: the round recovers by itself once the fault is fixed.
    if (round.attempts > (await deps.store.setting("round_max_attempts"))) logEvent("round_stuck", ids);
    const generate = await step();
    return generate ? { generate } : "advanced";
  } catch (err) {
    if (await endedByMove(err, round, deps)) return "advanced";
    logEvent("round_failed", { ...ids, ...errorFields(err) });
    return "failed";
  }
}

/** Runs a round's step; returns the round, still leased, when its step is an idea run. */
async function runStep(claimed: ClaimedRound, deps: StepDeps, s: ScheduleSettings): Promise<ClaimedRound | void> {
  const { store, now } = deps;
  const today = dayOf(now);
  let round = claimed;
  const ctx = await store.roundContext(round.id);
  const sent = await store.sentSteps(round.id);
  const action = nextAction(view(round, ctx, sent), today, s);

  switch (action.do) {
    case "wait":
      // Told there were no ideas, with a run killed since or the ideas never brought back: they still
      // can be. Waiting, the round isn't due again before its deadline, so this isn't a daily look.
      if (round.status === "generating" && ctx.paid && ctx.ideas.length === 0 && !sent.has("no_ideas_late") && (await restoreIdeas(round, deps))) {
        return sendHeadsUp(round, deps, s);
      }
      return finishStep(round, ctx, sent, { status: round.status }, deps, s);
    case "send":
      // A run that ended without reaching this (the process died) still brings the ideas back.
      if (isNoIdeas(action.send) && round.status === "generating" && (await restoreIdeas(round, deps))) {
        return sendHeadsUp(round, deps, s);
      }
      if (action.send === "no_ideas_late") await sendTooLate(round, ctx, sent, deps);
      else await sendStep(round, ctx, action.send, sent, deps);
      return finishStep(round, ctx, sent, { status: round.status }, deps, s, action.send);
    case "skip": {
      const ids = { round_id: round.id, user_id: round.userId };
      // Told the day before that no gift can arrive in time and that we'd skip: nothing more to say.
      // A key without its email (refused, or the process died) or a check that fails doesn't count.
      const toldLate = sent.has("no_ideas_late");
      if (toldLate && (await store.lateEmailSent(round.id).catch(() => false))) {
        return finishStep(round, ctx, sent, { status: "skipped" }, deps, s);
      }
      // Tell the buyer about a skip only if we asked or told them something (ruling 13, ALL-27 AC-9).
      // A rejection renames what was sent (heads_up@1), and that still counts (ALL-29 AC-13). A
      // round left waiting on our AI credit (T87) is told too: the miss is ours, not the buyer's.
      // So is one we searched for, so a search that came to nothing is never silent.
      if (!toldBefore(sent) && !toldLate && !ctx.waitingOnCredit && !(ctx.paid && ctx.ranIdeas)) {
        logEvent("round_skipped_silently", { ...ids, status: round.status });
        return finishStep(round, ctx, sent, { status: "skipped" }, deps, s);
      }
      // The deadline never waits on its email (ruling 12): a refused send is logged, not retried.
      const delivered = await trySend(round, ctx, action.send, sent, deps);
      if (!delivered) logEvent("round_skip_email_failed", ids);
      return finishStep(round, ctx, sent, { status: "skipped" }, deps, s, delivered ? action.send : null);
    }
    case "generate": {
      // No ideas yet: the idea pass runs one, after the rest of the tick. Ideas already saved
      // (a run that ended before its heads-up went): the heads-up goes now, with no run (B1).
      if (ctx.ideas.length === 0) return round;
      if (round.status !== "generating") {
        const regained = await moveToGenerating(round, deps);
        if (!regained) return; // another run took it in between; it carries on
        round = regained;
      }
      return sendHeadsUp(round, deps, s);
    }
    case "place":
    case "send_hold":
      // Only needs_attention rounds get these, and they run in runHeld.
      throw new Error(`${action.do} for a ${round.status} round`);
  }
}
