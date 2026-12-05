// Re-prices a person's open ideas after their address changes: the rate for their current
// address, then one SQL update of their `proposed` ideas at it (concierge.reprice_person_ideas).
// Arithmetic only: no idea run, AI or Zinc call, and no cost. It never fails the address save
// that called it; a failure is logged with ids only (E6), and the next run prices afresh.
import { taxCentsAt } from "@gifts-af/core";
import { errorFields, logEvent } from "@/lib/log";
import { concierge, fail } from "../purchase/store";
import { personTaxPlace, taxRateFor } from "../purchase/tax-rate";
import type { DbDeps } from "../zinc/types";

/** How many ideas it re-priced, or null when it failed (already logged). */
export async function repriceIdeas(deps: DbDeps, ids: { userId: string; personId: string }): Promise<number | null> {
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
    return data ?? 0;
  } catch (e) {
    logEvent("ideas.reprice_failed", { ...fields, ...errorFields(e) });
    return null;
  }
}

const PAGE = 1000;

// The rounds whose `proposed` ideas reprice_person_ideas re-prices: an idea in any other round
// (delivered, skipped, ...) is left alone, so the dry run must not count it. Mirrors the SQL's
// `r.status in (...)` (latest in 20261207100000_tax_off_switch_and_fee.sql); keep the two in step.
const REPRICED_ROUND_STATUSES = new Set(["generating", "awaiting_approval", "needs_attention", "ordered"]);

/** Each buyer and person with a `proposed` idea the re-price would touch, and those ideas' prices and saved tax. */
async function openIdeasByPerson(deps: DbDeps, userIds?: string[]) {
  const byPair = new Map<string, { userId: string; personId: string; ideas: { price: number; tax: number }[] }>();
  for (let from = 0; ; from += PAGE) {
    let q = concierge(deps)
      .from("gift_ideas")
      .select("id, user_id, person_id, price_cents, est_tax_cents, round_id, round:gift_rounds!gift_ideas_round_id_user_id_fkey(status)")
      .eq("status", "proposed")
      .not("person_id", "is", null);
    if (userIds) q = q.in("user_id", userIds);
    const { data, error } = await q.order("id").range(from, from + PAGE - 1);
    if (error) fail("Listing the open ideas failed", error);
    for (const i of data ?? []) {
      if (i.round_id !== null && !REPRICED_ROUND_STATUSES.has(i.round?.status ?? "")) continue;
      const key = `${i.user_id}/${i.person_id}`;
      const pair = byPair.get(key) ?? { userId: i.user_id, personId: i.person_id!, ideas: [] };
      pair.ideas.push({ price: i.price_cents, tax: i.est_tax_cents });
      byPair.set(key, pair);
    }
    if ((data ?? []).length < PAGE) break;
  }
  return [...byPair.values()];
}

export type RepriceOpenResult = {
  people: number;
  /** Ideas re-priced (a dry run: whose saved tax differs from their person's rate today). */
  changed: number;
  failed: number;
  /** Ids and counts only (E6); `changed` null when that person's re-price failed. */
  lines: { userId: string; personId: string; changed: number | null }[];
};

/**
 * Every person's open ideas at their address's rate, by the same rule as an address save
 * (repriceIdeas): the one-off for when tax by address ships, so ideas priced at the flat rate
 * before it agree with the buy screen. Idempotent: an idea already at its rate isn't touched,
 * so a second run changes nothing. `dryRun` reads the rates and counts, and writes nothing.
 * `userIds` limits it to those buyers.
 */
export async function repriceOpenIdeas(deps: DbDeps, o: { dryRun: boolean; userIds?: string[] }): Promise<RepriceOpenResult> {
  const pairs = await openIdeasByPerson(deps, o.userIds);
  const lines: RepriceOpenResult["lines"] = [];
  for (const p of pairs) {
    let changed: number | null;
    if (o.dryRun) {
      try {
        const rate = await taxRateFor(deps, p.userId, await personTaxPlace(deps, p.personId));
        changed = p.ideas.filter((i) => i.tax !== taxCentsAt(i.price, rate.bps)).length;
      } catch (e) {
        logEvent("ideas.reprice_failed", { user_id: p.userId, person_id: p.personId, ...errorFields(e) });
        changed = null;
      }
    } else {
      changed = await repriceIdeas(deps, { userId: p.userId, personId: p.personId });
    }
    lines.push({ userId: p.userId, personId: p.personId, changed });
  }
  return {
    people: lines.length,
    changed: lines.reduce((n, l) => n + (l.changed ?? 0), 0),
    failed: lines.filter((l) => l.changed === null).length,
    lines,
  };
}
