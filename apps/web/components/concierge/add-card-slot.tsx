import { unstable_rethrow } from "next/navigation";
import { errorFields, logEvent } from "@/lib/log";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { addCardState } from "@/modules/concierge";
import { AddCardPrompt } from "./add-card-prompt";
import type { StartCardResult } from "./start-card";

/**
 * Whether the signed-in buyer sees an Add a card prompt ("add", "paused") or nothing. Read with the
 * service role: the card column isn't the buyer's to read. A failed read shows nothing, so the
 * page is as it was rather than offering something that might be refused.
 */
export async function readAddCardState(): Promise<"add" | "paused" | null> {
  let userId: string | null = null;
  try {
    userId = (await (await createClient()).auth.getClaims()).data?.claims?.sub ?? null;
    if (!userId) return null;
    return await addCardState({ db: createAdminClient(), now: new Date() }, userId);
  } catch (error) {
    unstable_rethrow(error); // Next's end-of-prerender signal isn't a failure (ALL-87).
    logEvent("card.prompt_check_failed", { user_id: userId, ...errorFields(error) });
    return null;
  }
}

/** The prompt where it applies, else nothing. Put it inside a Suspense. */
export async function AddCardSlot({ heading, text, start }: { heading: string; text: string; start: () => Promise<StartCardResult> }) {
  const state = await readAddCardState();
  if (!state) return null;
  return <AddCardPrompt heading={heading} text={text} start={start} paused={state === "paused"} />;
}
