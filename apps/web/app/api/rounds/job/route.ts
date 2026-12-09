import vercelJson from "../../../../vercel.json";
import { buyingWiring, roundWiring } from "@/lib/wiring";
import { createAdminClient } from "@/lib/supabase/admin";
import { addTickCounts, createSupabaseMorningStore, dayOf, holdItem, runBuyerMessage, runMorningMessage, runOrderedMessage, runRoundMessage, type HoldEmail } from "@/modules/concierge";
import { isTestClock } from "../tick/tick";
import { handleCallback, queueSendJobs } from "../queue";
import { handleJob, jobMaxConcurrency } from "./job";

// A buyer message can place gifts at Zinc, so it gets the same 300 s as the tick. Next needs a literal here.
export const maxDuration = 300;

// Vercel's queue calls this (the trigger is in vercel.json), once per message. Idea runs share
// Zinc's rate by the trigger's maxConcurrency, read from that same file inside the call (E3).
export const POST = handleCallback(async (message, metadata) => {
  await handleJob(
    message,
    metadata,
    { vercelEnv: process.env.VERCEL_ENV, cronSecret: process.env.CRON_SECRET },
    async (m, now) => {
      const zincShare = jobMaxConcurrency(vercelJson);
      if (m.kind === "buyer") return runBuyerMessage(m, (await buyingWiring(now, process.env, {}, { zincShare })).engine);
      // A held "ordered" email (T122): it only emails, never places.
      if (m.kind === "ordered") return runOrderedMessage(m, (await buyingWiring(now)).engine);
      const morning = createSupabaseMorningStore();
      // A buyer's held round emails, as one (T129): it only emails.
      if (m.kind === "morning") return runMorningMessage(m, { ...(await roundWiring(now, process.env, zincShare)), morning });
      const cronSecret = process.env.CRON_SECRET;
      // handleJob refuses the message when the secret is unset; it also signs the follow-up.
      if (!cronSecret) throw new Error("CRON_SECRET is unset");
      const sendJobs = queueSendJobs(cronSecret);
      const base = await roundWiring(now, process.env, zincShare);
      // Only a round job holds its reminders and plain skips for the morning email (T129).
      const testClock = isTestClock(process.env.VERCEL_ENV);
      const hold: HoldEmail = (item) => holdItem(item, { morning, setting: (key) => base.store.setting(key), sendJobs, now, testClock });
      return runRoundMessage(m, { ...base, sendJobs, hold });
    },
    // A failed job counts toward the day's heartbeat, on the job's clock like the tick's.
    (_m, now) => addTickCounts(createAdminClient(), dayOf(now), now, { roundsFailed: 1 }),
  );
});
