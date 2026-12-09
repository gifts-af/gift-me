import type { StepKey } from "@gifts-af/core";
import { errorFields, logEvent } from "@/lib/log";
import { morningJob, type SendJobs } from "./fanout";
import type { MorningStore } from "./morning-store";
import type { ClaimedRound } from "./store";
import type { Extra } from "./steps";

// One email a morning (T129). A round job's reminders and plain skips wait on their round_sends
// row, and a delayed `morning` job sends each buyer one email. Only a round job holds: the inline
// tick, advanceRound and buyer jobs send at once, as before. Emails from the deadline close, the
// money path and the too-late email (T68) are never held: the round isn't closed until the email
// that decides what the buyer hears has gone.

/** The round steps whose email can wait for the morning email. */
export type HeldStep = "heads_up" | "reminder_1" | "reminder_2" | "final_notice" | "no_ideas" | "no_ideas_again" | "skipped";

const HELD: readonly StepKey[] = ["heads_up", "reminder_1", "reminder_2", "final_notice", "no_ideas", "no_ideas_again"];

/** Whether this step's email may wait. A skip only when nobody chose a gift (no held gift, nothing partly bought). */
export function heldStep(step: StepKey, round: Pick<ClaimedRound, "status">, extra: Extra): step is HeldStep {
  if (step === "skipped") return !extra.partial && round.status !== "needs_attention";
  return HELD.includes(step);
}

/** Holds a step's email; true when it waits for the morning job, false to send it now. Bound by the job route (E3). */
export type HoldEmail = (item: { userId: string; roundId: string; step: HeldStep }) => Promise<boolean>;

export type HoldDeps = { morning: MorningStore; setting: (key: string) => Promise<number>; sendJobs: SendJobs; now: Date; testClock: boolean };

/**
 * Marks the step's fresh round_sends row held and queues the morning job for after the wait.
 * False (send it now, as before) when the switch is off or unreadable, the row is gone, or the job
 * couldn't be queued and the hold was taken back. Never throws.
 */
export async function holdItem(item: Parameters<HoldEmail>[0], deps: HoldDeps): Promise<boolean> {
  const ids = { round_id: item.roundId, user_id: item.userId, step: item.step };
  let waitMinutes: number;
  try {
    if ((await deps.setting("morning_email_enabled")) !== 1) return false;
    waitMinutes = await deps.setting("morning_email_wait_minutes");
  } catch {
    return false;
  }
  let heldAt: string | null;
  try {
    heldAt = await deps.morning.hold(item.roundId, item.step);
  } catch (err) {
    logEvent("morning.hold_failed", { ...ids, ...errorFields(err) });
    return false;
  }
  if (heldAt === null) return false;

  const delaySeconds = waitMinutes * 60;
  // A test clock stamps the job with the time it runs, as the "ordered" job does.
  const at = deps.testClock ? new Date(deps.now.getTime() + delaySeconds * 1000).toISOString() : undefined;
  let queued = false;
  try {
    queued = (await deps.sendJobs([morningJob(item.userId, item.roundId, item.step, heldAt, delaySeconds, at)])).failed === 0;
  } catch {
    queued = false;
  }
  if (!queued) {
    try {
      // Taken back: send now. Already claimed by another buyer job: it goes in that email.
      if (!(await deps.morning.unhold(item.roundId, item.step, heldAt))) return true;
    } catch (err) {
      // Neither taken back nor queued: it stays held, and the tick's stuck check alerts on it.
      logEvent("morning.queue_failed", { ...ids, ...errorFields(err), alert: true });
      return true;
    }
    logEvent("morning.queue_failed", ids);
    return false;
  }
  logEvent("morning.held", ids);
  return true;
}
