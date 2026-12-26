import { buyingWiring } from "@/lib/wiring";
import { appSettingInt } from "@/lib/app-settings";
import { createAdminClient } from "@/lib/supabase/admin";
import { pruneLimitRows, runTick, tickHeartbeat, type TickHeartbeat } from "@/modules/concierge";
import { removeDeletedPhotos, runPhotoRepair, runReveals } from "@/modules/lists";
import { sendEmail } from "@/lib/resend";
import { siteUrl } from "@/lib/site-url";
import { queueSendJobs } from "../queue";
import { handleTick, handleTickStep, isTestClock, onlyStep, runHousekeeping } from "./tick";

// Placing gifts at Zinc can run for a while: one zinc_place_budget_ms (45 s by default) for the
// run, plus a request already in flight with its retries. 300 s is the most Vercel's Fluid
// compute allows on our plan; keep zinc_place_budget_ms well under it. Next needs a literal here.
export const maxDuration = 300;

// Called daily by Vercel Cron (vercel.json). Reads a request header, so it runs on every call.
// The engine gets the real buying side (ALL-32): stale orders are swept first, then held rounds
// are placed and their emails sent. With Zinc off here it still runs, placing nothing.
export async function GET(request: Request) {
  const vercelEnv = process.env.VERCEL_ENV;
  const cronSecret = process.env.CRON_SECRET;
  const zincBase = process.env.ZINC_API_BASE;
  const zincKey = process.env.ZINC_API_KEY;
  const zinc = zincBase && zincKey ? { base: zincBase, key: zincKey } : null;
  // Housekeeping after the rounds, in order: photos of removed gifts (ALL-78), after the rounds
  // so a storage problem can't touch them; then gifts with a link but no usable photo, tried
  // again (photo_repair_enabled switches it off).
  const housekeeping = {
    photo_cleanup: () => {
      const admin = createAdminClient();
      return removeDeletedPhotos(admin, (key) => appSettingInt(key, admin));
    },
    photo_repair: () => runPhotoRepair(createAdminClient(), zinc),
    // The day's card-visit and capture-read counts only need today's rows; older ones go.
    limit_rows: () => pruneLimitRows(createAdminClient()),
    // A week after an occasion, claimed gifts move to the list's archive (ALL-230, T131).
    list_reveals: (now: Date) =>
      runReveals(createAdminClient(), {
        now,
        send: (email) => sendEmail(email, { apiKey: process.env.RESEND_API_KEY, fetch }),
        siteUrl: siteUrl(),
      }),
  };

  // ?only=photo_repair, ?only=list_reveals or ?only=shipped_emails forces just that step, without the day's rounds; any
  // other value runs nothing. The shipped emails claim their own keys, so a forced run never repeats one.
  if (onlyStep(request) !== null) {
    return handleTickStep(request, { cronSecret, vercelEnv }, {
      photo_repair: housekeeping.photo_repair,
      list_reveals: housekeeping.list_reveals,
      shipped_emails: async () => (await buyingWiring(new Date())).engine.shippedEmails?.() ?? { sent: 0 },
    });
  }

  return handleTick(
    request,
    { cronSecret, vercelEnv },
    async (now) => {
      // handleTick refuses the call when the secret is unset; it also signs the queue messages.
      if (!cronSecret) throw new Error("CRON_SECRET is unset");
      const sendJobs = queueSendJobs(cronSecret);
      return runTick((await buyingWiring(now, process.env, {}, { sendJobs, testClock: isTestClock(vercelEnv) })).engine);
    },
    (now) => runHousekeeping(housekeeping, now),
    lazyHeartbeat(),
  );
}

// Built on first use, after handleTick's secret check, so a call without the secret never needs
// the admin client (and can't fail before the 401 when its env is missing).
function lazyHeartbeat(): TickHeartbeat {
  let made: TickHeartbeat | null = null;
  const get = () => (made ??= tickHeartbeat(createAdminClient()));
  return {
    started: (day, at) => get().started(day, at),
    finished: (day, at, result, counts) => get().finished(day, at, result, counts),
  };
}
