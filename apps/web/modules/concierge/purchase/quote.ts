// A card buyer's figures for where the picks ship: what the buy screen shows on every change of
// ship-to, and what a card buyer's approval checks against. The rate comes from the database
// for the destination (taxRateFor), so the page never holds the rate table or a learned rate,
// which could reveal a list owner's ZIP (T61, D38). Only reads: no write, no vendor call and no
// cost, so asking again costs a database read.
import { classifyTotal, type BudgetFit, type TaxSource } from "@gifts-af/core";
import { logEvent } from "@/lib/log";
import type { DbDeps } from "../zinc/types";
import { destinationFor, type ShipTo } from "./approve";
import { capsForPayer, pricePicksAt, readPayer, type PricedPick } from "./payer";
import { concierge, fail, readAccount, readRound, setting, type PurchaseDeps } from "./store";
import { destinationPlace, taxRateFor } from "./tax-rate";

/**
 * The picks priced at the ship-to's rate, in rank order (the order approval caps them in).
 * `totalCents` is the whole charge for them all; `capGoodsCents` (the goods caps added up) and
 * `neverMoreThanCents` are null when the Total is past the budget's allowance, so there's
 * nothing that can be bought. `fit` is the Total against the round's budget.
 */
export type RoundQuote = { picks: PricedPick[]; totalCents: number; capGoodsCents: number | null; neverMoreThanCents: number | null; fit: BudgetFit; taxSource: TaxSource };

/** The same answers approveAndBuy gives; `not_card` for a buyer whose screen keeps the saved estimate. */
export type QuoteError = "not_found" | "bad_ideas" | "no_address" | "not_card";

/** What a pick is priced from: its price, shipping and saved tax, and the fee already in its total. */
export async function pricedIdeas(deps: DbDeps, ids: string[]) {
  const { data, error } = await concierge(deps)
    .from("gift_ideas")
    .select("id, round_id, rank, price_cents, est_shipping_cents, est_tax_cents, est_total_cents")
    .in("id", ids);
  if (error) fail("Loading the ideas failed", error);
  return new Map((data ?? []).map((i) => [i.id, i]));
}

/**
 * Takes plain database deps: it calls no vendor. (Any PurchaseDeps will do as well.)
 */
export async function quoteRound(deps: DbDeps, input: { userId: string; roundId: string; ideaIds: string[]; shipTo: ShipTo }): Promise<RoundQuote | QuoteError> {
  const { userId, roundId, ideaIds } = input;
  const round = await readRound(deps, roundId);
  if (!round || round.user_id !== userId) return "not_found";
  if (ideaIds.length === 0 || new Set(ideaIds).size !== ideaIds.length) return "bad_ideas";
  const ideas = await pricedIdeas(deps, ideaIds);
  if (ideaIds.some((id) => ideas.get(id)?.round_id !== roundId)) return "bad_ideas";

  // A wallet buyer buys at the saved estimate, so there's nothing to re-price. An account with
  // no row has no card saved, so no card figures either.
  const payer = await readPayer(deps, userId);
  if (payer.mode !== "connect") return "not_card";
  const account = await readAccount(deps, userId);
  if (!account) return "not_card";

  // The same destination approval would ship to, refused the same way: a typed address that
  // fails checkAddress, or one typed for a person whose list owner shares theirs (T61, T88).
  // destinationFor only reads the database from its deps.
  const dest = await destinationFor(deps as PurchaseDeps, userId, round.person_id, input.shipTo);
  if (!dest) return "no_address";
  const [rate, marginPct] = await Promise.all([taxRateFor(deps, userId, destinationPlace(dest)), setting(deps, "order_price_margin_pct")]);

  const ordered = ideaIds.map((id) => ideas.get(id)!).sort((a, b) => a.rank - b.rank);
  const picks = pricePicksAt(ordered, rate.bps, payer.fees);
  const charges = picks.map((p) => p.chargeCents);
  const totalCents = charges.reduce((a, b) => a + b, 0);
  const fit = classifyTotal(totalCents, round.budget_cents, account.over_budget_pct);
  // Confirmed, as the screen's figures are shown before the buyer chooses "Buy anyway"; past the
  // allowance there are no caps.
  const caps = capsForPayer(round, charges, account, true, payer, marginPct, 0);
  // Ids and the rate's source only: never the state, ZIP or street (E6).
  logEvent("order.quoted", { round_id: roundId, user_id: userId, picks: picks.length, tax_source: rate.source });
  return {
    picks,
    totalCents,
    capGoodsCents: typeof caps === "string" ? null : caps.caps.reduce((a, b) => a + b, 0),
    neverMoreThanCents: typeof caps === "string" ? null : caps.neverMoreThanCents,
    fit,
    taxSource: rate.source,
  };
}
