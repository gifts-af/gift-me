// Re-prices a person's open ideas after their address changes: the rate for their current
// address, then one SQL update of their `proposed` ideas at it (concierge.reprice_person_ideas).
// Arithmetic only: no idea run, AI or Zinc call, and no cost. It never fails the address save
// that called it; a failure is logged with ids only (E6), and the next run prices afresh.
import { errorFields, logEvent } from "@/lib/log";
import { concierge, fail } from "../purchase/store";
import { personTaxPlace, taxRateFor } from "../purchase/tax-rate";
import type { DbDeps } from "../zinc/types";

export async function repriceIdeas(deps: DbDeps, ids: { userId: string; personId: string }): Promise<void> {
  const fields = { user_id: ids.userId, person_id: ids.personId };
  try {
    const rate = await taxRateFor(deps, ids.userId, await personTaxPlace(deps, ids.personId));
    const { data, error } = await concierge(deps).rpc("reprice_person_ideas", {
      p_user_id: ids.userId,
      p_person_id: ids.personId,
      p_rate_bps: rate.bps,
    });
    if (error) fail("Re-pricing ideas failed", error);
    logEvent("ideas.repriced", { ...fields, ideas: data ?? 0, tax_source: rate.source });
  } catch (e) {
    logEvent("ideas.reprice_failed", { ...fields, ...errorFields(e) });
  }
}
