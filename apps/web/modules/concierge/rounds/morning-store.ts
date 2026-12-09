import "server-only";
import type { Database, StepKey } from "@gifts-af/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import type { HeldStep } from "./morning";

// One email a morning (T129): a held email is its own round_sends row, marked with held_at. Thin
// glue on the service-role client, like notify/store.ts; every write is one statement on
// round_sends. Nothing personal is stored: times and a batch id only (T42).

/** A held row as the morning job claims it. */
export type HeldSend = { roundId: string; userId: string; step: StepKey; heldAt: string };

export interface MorningStore {
  /** Marks a step's fresh row held; returns its held_at, or null if the row is gone. */
  hold(roundId: string, step: HeldStep): Promise<string | null>;
  /** Clears the hold this call set; false when a job already claimed it. */
  unhold(roundId: string, step: HeldStep, heldAt: string): Promise<boolean>;
  /** Claims all of a buyer's held rows not yet claimed, in one statement; oldest held first. */
  claim(userId: string, batchId: string): Promise<HeldSend[]>;
  /** Gives a batch's still-held rows back, for the next delivery of the message. */
  unclaim(batchId: string): Promise<void>;
  /** Clears the hold of these rows of the batch: sent, or dropped with the key kept. */
  finish(batchId: string, keys: { roundId: string; step: StepKey }[]): Promise<void>;
  /** release_held_send: forgets the key and makes the round due now. */
  release(roundId: string, step: StepKey, batchId: string): Promise<boolean>;
  /** How many rows have been held longer than `minutes`, for the tick's alert. */
  heldLongerThan(minutes: number): Promise<number>;
}

function fail(what: string, error: { message: string }): never {
  throw new Error(`${what}: ${error.message}`);
}

/** The service-role client; tests pass one for the local database (E3). */
export function createSupabaseMorningStore(db: SupabaseClient<Database> = createAdminClient()): MorningStore {
  const sends = () => db.schema("concierge").from("round_sends");
  return {
    async hold(roundId, step) {
      const { data, error } = await sends()
        .update({ held_at: new Date().toISOString() })
        .eq("round_id", roundId)
        .eq("step", step)
        .is("held_at", null)
        .is("held_batch", null)
        .select("held_at");
      if (error) fail("Holding the email failed", error);
      return data[0]?.held_at ?? null;
    },

    async unhold(roundId, step, heldAt) {
      const { data, error } = await sends()
        .update({ held_at: null })
        .eq("round_id", roundId)
        .eq("step", step)
        .eq("held_at", heldAt)
        .is("held_batch", null)
        .select("step");
      if (error) fail("Unholding the email failed", error);
      return data.length > 0;
    },

    async claim(userId, batchId) {
      const { data, error } = await sends()
        .update({ held_batch: batchId, claimed_at: new Date().toISOString() })
        .eq("user_id", userId)
        .not("held_at", "is", null)
        .is("held_batch", null)
        .select("round_id, user_id, step, held_at");
      if (error) fail("Claiming the held emails failed", error);
      return data
        .map((r) => ({ roundId: r.round_id, userId: r.user_id, step: r.step as StepKey, heldAt: r.held_at! }))
        .sort((a, b) => Date.parse(a.heldAt) - Date.parse(b.heldAt));
    },

    async unclaim(batchId) {
      const { error } = await sends().update({ held_batch: null, claimed_at: null }).eq("held_batch", batchId).not("held_at", "is", null);
      if (error) fail("Unclaiming the held emails failed", error);
    },

    async finish(batchId, keys) {
      for (const k of keys) {
        // A rejection may have renamed it (heads_up@1) since the claim: finish that too, or it stays held.
        const { error } = await sends()
          .update({ held_at: null })
          .eq("round_id", k.roundId)
          .eq("held_batch", batchId)
          .or(`step.eq.${k.step},step.like.${k.step}@*`);
        if (error) fail("Finishing the held email failed", error);
      }
    },

    async release(roundId, step, batchId) {
      const { data, error } = await db.schema("concierge").rpc("release_held_send", { p_round_id: roundId, p_step: step, p_batch: batchId });
      if (error) fail("Releasing the held email failed", error);
      return data === true;
    },

    async heldLongerThan(minutes) {
      const before = new Date(Date.now() - minutes * 60_000).toISOString();
      const { count, error } = await sends().select("step", { count: "exact", head: true }).lt("held_at", before);
      if (error) fail("Counting the held emails failed", error);
      return count ?? 0;
    },
  };
}
