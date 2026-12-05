// Who pays for a buyer's gifts and with which fees, for every reader that shows or judges a
// total. A wallet buyer's total is the idea's saved est_total_cents (goods plus Zinc's wallet
// fee). A card buyer's is the whole charge: the goods plus the GiftsAF fee at today's
// settings (planning 59, 61), which counts toward the person's budget (planning 66). Nothing
// card-shaped is saved on the idea, so a fee change or a switch of payer never goes stale.
import { cardPickCapCents, chargeCents, goodsCapCents, listBuyCapCents, repricedAt, type FeeInputs } from "@gifts-af/core";
import type { DbDeps } from "../zinc/types";
import { capsFor, type ApproveError } from "./approve";
import { concierge, fail, setting, type Account, type RoundRow } from "./store";

export type Payer = { mode: "zinc_wallet"; feeCents: number } | { mode: "connect"; fees: FeeInputs };

/**
 * The buyer's way of paying, from accounts.funding_mode, with today's fee settings. No account
 * row pays by card, the column's default, so a new account is a card buyer. (approve_round and
 * replace_failed_order still read a missing row as wallet, but an account with no row has no
 * card, so no paid features, and never reaches them.) The margin is its two parts
 * (card_margin_cents). A missing setting throws (T23).
 */
export async function readPayer(d: DbDeps, userId: string): Promise<Payer> {
  const { data, error } = await concierge(d).from("accounts").select("funding_mode").eq("user_id", userId).maybeSingle();
  if (error) fail("Reading how the buyer pays failed", error);
  if ((data?.funding_mode ?? "connect") !== "connect") return { mode: "zinc_wallet", feeCents: await setting(d, "zinc_order_fee_cents") };
  const [ai, running, zincFeeCents, cardFeeBps, cardFeeFixedCents] = await Promise.all([
    setting(d, "fee_part_ai_cents"),
    setting(d, "fee_part_running_cents"),
    setting(d, "zinc_fee_cents"),
    setting(d, "card_fee_bps"),
    setting(d, "card_fee_fixed_cents"),
  ]);
  return { mode: "connect", fees: { marginCents: ai + running, zincFeeCents, cardFeeBps, cardFeeFixedCents } };
}

/** What an idea costs this buyer: the wallet total, or the whole card charge. */
export function ideaTotalCents(i: { goods_cents: number | null; est_total_cents: number }, p: Payer): number {
  if (p.mode === "zinc_wallet") return i.est_total_cents;
  if (i.goods_cents === null) throw new Error("The idea has no goods total saved.");
  return chargeCents(i.goods_cents, p.fees);
}

/** One pick re-priced at a tax rate: the idea's three saved totals at that rate, and a card buyer's whole charge on them. */
export type PricedPick = { ideaId: string; taxCents: number; goodsCents: number; estTotalCents: number; chargeCents: number };

/**
 * Each pick at `rateBps`, in the order given: the same re-price the database's
 * reprice_person_ideas does (tax on the price alone, the fee already in the total kept: total
 * less goods, as approve_round checks it), then the card charge on the new goods. The buy
 * screen's quote and a card buyer's approval both price this way, so the figure shown is the
 * figure checked.
 */
export function pricePicksAt(
  ideas: { id: string; price_cents: number; est_shipping_cents: number; goods_cents: number | null; est_total_cents: number }[],
  rateBps: number,
  fees: FeeInputs,
): PricedPick[] {
  return ideas.map((i) => {
    if (i.goods_cents === null) throw new Error("The idea has no goods total saved.");
    const r = repricedAt({ priceCents: i.price_cents, shippingCents: i.est_shipping_cents, goodsCents: i.goods_cents, totalCents: i.est_total_cents }, rateBps);
    return { ideaId: i.id, taxCents: r.taxCents, goodsCents: r.goodsCents, estTotalCents: r.totalCents, chargeCents: chargeCents(r.goodsCents, fees) };
  });
}

/** The fee inputs a card order was approved with, as approve_round saved them. */
export function savedFees(o: { margin_cents: number | null; zinc_fee_cents: number | null; card_fee_bps: number | null; card_fee_fixed_cents: number | null }): FeeInputs {
  if (o.margin_cents === null || o.zinc_fee_cents === null || o.card_fee_bps === null || o.card_fee_fixed_cents === null) {
    throw new Error("A card order has no fee inputs saved.");
  }
  return { marginCents: o.margin_cents, zincFeeCents: o.zinc_fee_cents, cardFeeBps: o.card_fee_bps, cardFeeFixedCents: o.card_fee_fixed_cents };
}

/**
 * Each pick's goods cap (max_price) and the most the buyer can be charged. `totals` are
 * ideaTotalCents for this payer. A card buyer runs the same budget math on whole charges with
 * no separate fee, each capped at its price plus the margin plus the fee at that price
 * (cardPickCapCents); within a budget, the budget only lowers that. With no budget, or a confirmed
 * over-budget round, each stays at its own total (maxPriceCents). Then each charge becomes a goods cap.
 * `maxCharges` is what approve_round saves for each (card_charge_cents of the cap), so the
 * figure shown is the one saved.
 */
export function capsForPayer(
  round: Pick<RoundRow, "budget_cents">,
  totals: number[],
  account: Pick<Account, "over_budget_pct">,
  confirmed: boolean,
  p: Payer,
  marginPct: number,
  committedCents: number,
): { caps: number[]; maxCharges: number[] | null; neverMoreThanCents: number } | ApproveError {
  if (p.mode === "zinc_wallet") {
    const fit = capsFor(round, totals, account, confirmed, { feeCents: p.feeCents, marginPct }, committedCents);
    return typeof fit === "string" ? fit : { ...fit, maxCharges: null };
  }
  let pickCaps: number[];
  try {
    pickCaps = totals.map((t) => cardPickCapCents(t, p.fees, marginPct));
  } catch (e) {
    if (e instanceof RangeError) return "over_budget";
    throw e;
  }
  const fit = capsFor(round, totals, account, confirmed, { feeCents: 0, marginPct }, committedCents, pickCaps);
  if (typeof fit === "string") return fit;
  try {
    const caps = fit.caps.map((charge) => goodsCapCents(charge, p.fees));
    const maxCharges = caps.map((cap) => chargeCents(cap, p.fees));
    return { caps, maxCharges, neverMoreThanCents: maxCharges.reduce((a, b) => a + b, 0) };
  } catch (e) {
    // A charge too small to cover the fees: there's no room for this gift.
    if (e instanceof RangeError) return "over_budget";
    throw e;
  }
}

/**
 * A list-bought gift's goods cap and most it can cost, on its own budget (T104): its total plus
 * the price margin, never above `shownMaxCents`, the cap ("never charge more than") the buyer saw (null when
 * nothing was shown yet). No round budget and no other order counts. Units as capsForPayer: a card
 * buyer's cap is worked on the whole charge with fee 0, no more than its price plus the margin plus
 * the fee at that price (cardPickCapCents), then turned into a goods cap.
 */
export function listBuyCapsForPayer(
  totalCents: number,
  p: Payer,
  marginPct: number,
  shownMaxCents: number | null,
): { caps: [number]; maxCharges: number[] | null; neverMoreThanCents: number } | "over_budget" {
  try {
    // List buying is card-only (buy_list_gift refuses a wallet buyer). A wallet payer reaches
    // here only through replaceFailedOrder, re-buying a list gift after the buyer switched how they pay.
    if (p.mode === "zinc_wallet") {
      const shown = shownMaxCents === null ? Number.MAX_SAFE_INTEGER : shownMaxCents - p.feeCents;
      if (shown <= 0) return "over_budget";
      const cap = listBuyCapCents({ totalCents, feeCents: p.feeCents, marginPct, shownCapCents: shown });
      return { caps: [cap], maxCharges: null, neverMoreThanCents: cap + p.feeCents };
    }
    const shown = shownMaxCents ?? Number.MAX_SAFE_INTEGER;
    const charge = Math.min(listBuyCapCents({ totalCents, feeCents: 0, marginPct, shownCapCents: shown }), cardPickCapCents(totalCents, p.fees, marginPct));
    const cap = goodsCapCents(charge, p.fees);
    const maxCharge = chargeCents(cap, p.fees);
    return { caps: [cap], maxCharges: [maxCharge], neverMoreThanCents: maxCharge };
  } catch (e) {
    if (e instanceof RangeError) return "over_budget";
    throw e;
  }
}
