// Buying a gift straight (T104, T111): Buy (checkGift) and Buy now (buyGift), for a gift on the
// person's linked list (the list buy), or an AI idea on Gift ideas or a saved gift (the direct
// buy: the list buy with a source). Either is a round purchase: Buy now's one database
// transaction (buy_list_gift, buy_direct_gift) finds or makes this year's round for the occasion,
// takes its lease, adds the gift as an idea and orders it, marked list_buy, beside any gift the
// round already has. The round screen's placing code then places it. A direct buy of a product on
// the person's linked list is that list gift's list buy, so it's claimed.
//
// Money: every Zinc lookup is counted before it's made (take_ and use_list_buy_check, or the
// direct ones, against the same daily limits), and recorded as a cost. A gift we can't buy (a
// store Zinc can't order from, one it can only check with no list price, any check-only store for
// a direct buy, an AI idea or saved gift whose saved product isn't its link's) or a product
// already given to the person takes no check at all.
//
// Tax is estimated for where the gift ships (T116): Buy at the person's address (the flat rate
// when they have none), Buy now at the destination it's sent to, after its fresh lookup.
//
// The cap M ("never charge more than") is saved on the check row when Buy shows it, with the
// price it was worked from, and Buy now reads it back from there, never from the page. The page
// sends the M it shows only so a mismatch (quotes for two ship-tos answered out of order) is
// refused with fresh figures rather than bought under an M the buyer didn't see. A list-bought
// gift has its own cap: its estimate plus the price margin, never above M, and no round budget
// (T104). Nothing is written
// to rounds, ideas or orders before Buy now's checks pass; a refusal rolls it all back.
//
// Events carry ids, cents and reason codes only (E6): never the gift's name, link or address.
import {
  arriveBy,
  chargeCents,
  isShippableAddress,
  committedSpendCents,
  addDays,
  compareDates,
  listBuyOccasions,
  pickOffer,
  roundStartDate,
  taxCentsAt,
  type CalendarDate,
  type OccasionKind,
  type OccasionRule,
  type TaxSource,
  possessive,
} from "@gifts-af/core";
import { extractAsin, isAmazonHost, storeName } from "@gifts-af/core/store-page/link";
import { z } from "zod";
import { errorFields, logEvent } from "@/lib/log";
import type { Cost, RecordCost } from "../costs/record";
import { hasPaidFeatures } from "../paid-features";
import { occasionWord } from "../rounds/emails";
import { cardBuyer, type FeeSheet } from "../stripe/card";
import { ZincError } from "../zinc/client";
import type { DbDeps } from "../zinc/types";
import { listGiftQuote, listGiftRoute, storeKey, type ListGiftRoute, type ZincStep } from "../zinc/products";
import { destinationFor, moneyFields, notPaidError, orderOutcome, saveDestination, tellCustomer, type Destination, type GiftOutcome, type ShipTo } from "./approve";
import { listBuyCapsForPayer, type Payer } from "./payer";
import { asCommitted, placeRound } from "./place";
import type { QuoteDeps } from "./replace";
import { destinationPlace, taxRateFor } from "./tax-rate";
import {
  buyerAddress,
  concierge,
  fail,
  liveOrders,
  recipientAddress,
  scheduleSettings,
  setting,
  withLease,
  type OrderRow,
  type PurchaseDeps,
} from "./store";

/** Placing's deps plus the app's own Zinc key for the price lookups, and where their cost goes. */
export type ListBuyDeps = PurchaseDeps & { lookup: QuoteDeps["lookup"]; recordCost: RecordCost };

/**
 * What Buy is for: a gift on the person's linked list, an AI idea on Gift ideas (no round yet), or
 * a saved gift. The last two are the direct buy, behind direct_buy_enabled too.
 */
export type GiftSource = { kind: "list"; listItemId: string } | { kind: "idea"; ideaId: string } | { kind: "saved"; savedGiftId: string };

const sourceId = (s: GiftSource) => (s.kind === "list" ? s.listItemId : s.kind === "idea" ? s.ideaId : s.savedGiftId);
const sameSource = (a: GiftSource, b: GiftSource) => a.kind === b.kind && sourceId(a) === sourceId(b);
/** The ids an event carries for a gift (E6): a list gift's as before; a direct one's by source. */
const sourceIds = (s: GiftSource): Record<string, string> => (s.kind === "list" ? { list_item_id: s.listItemId } : { source: s.kind, source_id: sourceId(s) });

/** One occasion the gift can be bought for, with its budget line, so the For picker needs no server call. */
export type ListBuyOccasionView = {
  occasionId: string;
  kind: OccasionKind;
  occasionDate: CalendarDate;
  /** This year's round for it, when there is one. */
  roundId: string | null;
  /** No live gift on it yet: this gift counts as the occasion's gift and stops its reminders. */
  firstGift: boolean;
  /** Why Buy now can't be used for it right now (AC-6); null when it can. */
  blocked: "busy" | "needs_you" | "generating" | "wallet" | null;
  /** The budget and what the round's other gifts already hold; null when there's no budget. */
  budget: { budgetCents: number; orderedCents: number } | null;
  /** How far this gift takes it over the budget; null when it doesn't. Buy now then needs Buy anyway. */
  overBudgetCents: number | null;
};

/** What the Buy page shows (AC-3). Nothing but the check row is saved until Buy now. */
export type ListBuyView = {
  /** Buy now sends it back; it works once, for this buyer and gift, for list_buy_check_minutes. */
  checkId: string;
  gift: {
    /** What Buy now buys: the source Buy was tapped on, or the list gift it is (a direct gift on their list). */
    source: GiftSource;
    title: string;
    /** The store's display name ("Amazon", "etsy.com"). */
    store: string;
    imageUrl: string | null;
    productUrl: string;
    /** "live": Zinc's price today; "list": a store Zinc can only check, priced from the list (AC-15). */
    priced: "live" | "list";
    arriveBy: CalendarDate;
  };
  /** Today's figures; `totalCents` is the whole card charge, the GiftsAF fee included. */
  quote: { priceCents: number; shippingCents: number; taxCents: number; goodsCents: number; feeCents: number; totalCents: number };
  /** The (i) breakdown of the GiftsAF fee, at today's settings. */
  fee: FeeSheet;
  /** The cap ("never charge more than"): the most the card can be charged. */
  neverMoreThanCents: number;
  /** Nearest first; each passes both delivery tests (AC-4). */
  occasions: ListBuyOccasionView[];
  /** The default: the one asked for when it's offered, else the nearest (AC-4). */
  occasionId: string;
  /** The default occasion's budget line, as in `occasions`. */
  budget: ListBuyOccasionView["budget"];
  overBudgetCents: number | null;
  /**
   * Where it can ship: city and state only (T61); null where there's none yet, which the page asks
   * for. `shared`: a list owner's address, which decides for the person, so it's never asked for.
   */
  shipTo: { recipient: { city: string; state: string; shared: boolean } | null; buyer: { city: string; state: string } | null };
  /** No phone saved yet: the Buy page asks for one, and Buy now saves it first (stores need one). */
  needsPhone: boolean;
};

export type ListBuyError =
  | "off"
  | "not_allowed"
  | "no_card"
  | "no_phone"
  | "bad_phone"
  | "not_yours"
  | "check"
  | "limit_user"
  | "limit_total"
  | "unsupported"
  | "out_of_stock"
  | "unavailable"
  | "no_occasion"
  | "no_address"
  | "needs_confirmation"
  | "gift_message_too_long"
  | "busy"
  | "needs_you"
  | "generating"
  | "arrived"
  | "closed"
  | "wallet"
  | "past_ship_by"
  | "replaced"
  | "not_shared"
  | "claimed"
  | "already_bought"
  | "changed"
  | "price_changed"
  | "bad_dates"
  | "address_changed"
  /** Buy now's shown "never more than" isn't the one saved on its check (quotes saved out of order): the page quotes again. */
  | "shown_changed"
  /** A direct buy's AI idea was replaced by an idea run, or its saved gift removed, since Buy. */
  | "gone"
  /** A direct buy's product went onto the person's list since Buy: Buy again buys it from the list. */
  | "on_list";

/**
 * A refusal. `view`: fresh figures on a fresh check, for changed, price_changed and
 * needs_confirmation. `roundId`: the round that needs the buyer first (needs_you).
 */
export type ListBuyRefusal = {
  ok: false;
  error: ListBuyError;
  view?: ListBuyView;
  roundId?: string;
  noOccasion?: "none" | "too_late";
  /** The store with nothing new in stock (out_of_stock), as the buyer knows it: "Amazon" or "Walmart". */
  store?: string;
};

export type ListBuyInput = {
  userId: string;
  personId: string;
  listItemId: string;
  occasionId: string;
  checkId: string;
  /** The page showed the over-budget line and the buyer tapped Buy anyway (AC-13). */
  overBudgetConfirmed: boolean;
  shipTo: ShipTo;
  giftMessage: string | null;
  /** The M the page shows; Buy now buys only under the M saved on its check when it's this one (T104). */
  shownMaxCents: number;
};

const ON_THEIR_LIST = "On their list";

/** The offers stores as a buyer names them, for out_of_stock. */
const STORE_WORD = { amazon: "Amazon", walmart: "Walmart" } as const;

// ─── Buy ────────────────────────────────────────────────────────────────────

/** Buy for a gift on the person's list: checkGift with a list source. */
export function checkListGift(
  input: { userId: string; personId: string; listItemId: string; occasionId?: string },
  deps: ListBuyDeps,
): Promise<ListBuyView | ListBuyRefusal> {
  const { listItemId, ...rest } = input;
  return checkGift({ ...rest, source: { kind: "list", listItemId } }, deps);
}

/**
 * Buy (AC-3, AC-7): one counted price lookup, then the Buy page's figures. Nothing is written but
 * the check row, which keeps the cap ("never charge more than") shown. `occasionId` picks the
 * default occasion when it's offered. A gift we can't buy, or a product already on its way to the
 * person, is refused before any check is taken.
 */
export async function checkGift(
  input: { userId: string; personId: string; source: GiftSource; occasionId?: string },
  deps: ListBuyDeps,
): Promise<ListBuyView | ListBuyRefusal> {
  const ids = { user_id: input.userId, person_id: input.personId, ...sourceIds(input.source) };
  const refuse = (r: ListBuyRefusal): ListBuyRefusal => {
    logEvent("list_buy.check_refused", { ...ids, reason: r.error });
    return r;
  };
  const g = await gate(deps, input.userId, input.source.kind !== "list");
  if ("ok" in g) return refuse(g);
  const ctx = await readContext(deps, input);
  if ("ok" in ctx) return refuse(ctx);
  const before = await beforeLookup(deps, ctx, input.occasionId);
  if (before) return refuse(before);

  const c = concierge(deps);
  const { data, error } =
    ctx.source.kind === "list"
      ? await c.rpc("take_list_buy_check", { p_user_id: input.userId, p_list_item_id: ctx.source.listItemId })
      : await c.rpc("take_direct_buy_check", { p_user_id: input.userId, p_source: ctx.source.kind, p_source_id: sourceId(ctx.source) });
  if (error) fail("Taking a price check failed", error);
  const taken = z
    .union([z.object({ ok: z.literal(true), check_id: z.string() }), z.object({ ok: z.literal(false), reason: z.enum(["user_limit", "total_limit", "off"]) })])
    .parse(data);
  if (!taken.ok) return refuse({ ok: false, error: taken.reason === "off" ? "off" : taken.reason === "user_limit" ? "limit_user" : "limit_total" });

  // The page opens on the person as the ship-to, so Buy prices there: flat when they have no address yet.
  const rate = await taxRateFor(deps, input.userId, ctx.recipient ? destinationPlace(ctx.recipient) : null);
  const quote = await priceGift(deps, ctx, input.userId, taken.check_id, rate.bps);
  if ("ok" in quote) return refuse(quote);
  const view = await showView(deps, ctx, g, quote, taken.check_id, input.occasionId);
  if ("ok" in view) return refuse(view);
  // A direct gift on their list was checked as that list gift: the event names both.
  logEvent("list_buy.checked", {
    ...ids,
    ...(sameSource(ctx.source, input.source) ? {} : sourceIds(ctx.source)),
    check_id: view.checkId,
    cents: view.neverMoreThanCents,
    tax_source: rate.source,
  });
  return view;
}

// ─── Buy now ────────────────────────────────────────────────────────────────

/** Buy now for a gift on the person's list: buyGift with a list source. */
export function buyFromList(input: ListBuyInput, deps: ListBuyDeps): Promise<BuyResult> {
  const { listItemId, ...rest } = input;
  return buyGift({ ...rest, source: { kind: "list", listItemId } }, deps);
}

export type BuyGiftInput = Omit<ListBuyInput, "listItemId"> & { source: GiftSource };
type BuyResult = { ok: true; roundId: string; outcome: GiftOutcome } | ListBuyRefusal;

/**
 * Buy now (AC-7 to AC-12; the direct buy's AC-8): the check is used (and Buy now's lookup
 * counted) before the price is looked up again; then one transaction buys it under M, and it's
 * placed as the round screen places a gift. `outcome` is the new gift's own, whatever the round's
 * other gift is doing.
 */
export async function buyGift(input: BuyGiftInput, deps: ListBuyDeps): Promise<BuyResult> {
  const ids = { user_id: input.userId, person_id: input.personId, ...sourceIds(input.source), occasion_id: input.occasionId };
  const refuse = (r: ListBuyRefusal, extra: Record<string, string | boolean> = {}): ListBuyRefusal => {
    logEvent("list_buy.refused", { ...ids, ...(r.roundId ? { round_id: r.roundId } : {}), reason: r.error, ...extra });
    return r;
  };
  const g = await gate(deps, input.userId, input.source.kind !== "list");
  if ("ok" in g) return refuse(g);
  // Every order needs a phone (check_card_order); the page saves it before Buy now.
  if (g.phone === null) return refuse({ ok: false, error: "no_phone" });
  const giftMessage = input.giftMessage?.trim() || null;
  if (giftMessage && giftMessage.length > (await setting(deps, "zinc_gift_message_max_chars"))) return refuse({ ok: false, error: "gift_message_too_long" });
  const ctx = await readContext(deps, input);
  if ("ok" in ctx) return refuse(ctx);
  // The product went onto their list since Buy: its check is a direct one, so Buy again (as the list gift).
  if (!sameSource(ctx.source, input.source)) return refuse({ ok: false, error: "on_list" });
  if (!ctx.occasions.some((o) => o.id === input.occasionId)) return refuse({ ok: false, error: "not_yours" });
  const before = await beforeLookup(deps, ctx, input.occasionId);
  if (before) return refuse(before);
  // A typed address saved over one that appeared since Buy would replace it; the page reloads.
  if (await addressAppeared(deps, input.userId, input.personId, input.shipTo)) return refuse({ ok: false, error: "address_changed" });
  const dest = await destinationFor(deps, input.userId, input.personId, input.shipTo);
  if (!dest) return refuse({ ok: false, error: "no_address" });
  // Priced where it ships, so the tax of an address just entered is the one its quote showed.
  const rate = await taxRateFor(deps, input.userId, destinationPlace(dest));

  // The page shows another M than the check holds (two ship-to quotes saved out of order): never
  // buy under an M the buyer didn't see (T104, as shownTooLow does on the round screen). Asked
  // before the check is used, so it costs no lookup and no check; the page quotes its ship-to
  // again, which saves the M it shows, and Buy now works on the next tap.
  const c = concierge(deps);
  const saved = await c.from("list_buy_checks").select("user_id, shown_max_cents").eq("id", input.checkId).maybeSingle();
  if (saved.error) fail("Reading the price check failed", saved.error);
  // Someone else's or a missing check is use_*_buy_check's to refuse, in its own words.
  if (saved.data && saved.data.user_id === input.userId && saved.data.shown_max_cents !== input.shownMaxCents) {
    return refuse({ ok: false, error: "shown_changed" });
  }

  // The check, used before the lookup: a replayed, foreign or stale one costs nothing.
  const source = ctx.source;
  const used =
    source.kind === "list"
      ? await c.rpc("use_list_buy_check", { p_user_id: input.userId, p_list_item_id: source.listItemId, p_check_id: input.checkId })
      : await c.rpc("use_direct_buy_check", { p_user_id: input.userId, p_source: source.kind, p_source_id: sourceId(source), p_check_id: input.checkId });
  if (used.error) {
    const word = used.error.code === "P0001" ? used.error.message.replace(/^use_(list|direct)_buy_check: /, "") : "";
    if (word === "check") return refuse({ ok: false, error: await whyCheckRefused(deps, { ...input, source }) });
    if (word === "user_limit" || word === "total_limit") return refuse({ ok: false, error: word === "user_limit" ? "limit_user" : "limit_total" });
    if (word === "off") return refuse({ ok: false, error: "off" });
    fail("Using the price check failed", used.error);
  }
  const shownMaxCents = z.number().int().positive().parse(used.data);
  // A quote re-saved it between the read above and the use (rare): this check is spent, so Buy again.
  if (shownMaxCents !== input.shownMaxCents) return refuse({ ok: false, error: "check" });
  const shown = await checkRow(deps, input.checkId);

  // A store Zinc can only check isn't looked up again: its price is the list's (AC-15).
  const quote = await priceGift(deps, ctx, input.userId, input.checkId, rate.bps, { recheck: true });
  if ("ok" in quote) return refuse(quote);
  const fresh = async (error: "changed" | "price_changed" | "needs_confirmation"): Promise<ListBuyRefusal> => {
    // The fees may have changed too (fees_changed): the fresh view is worked out at today's.
    const today = error === "needs_confirmation" ? g : await gate(deps, input.userId, source.kind !== "list");
    if ("ok" in today) return refuse(today);
    // The fresh check keeps the old one's source (reissue_list_buy_check).
    const { data, error: e } = await c.rpc("reissue_list_buy_check", { p_user_id: input.userId, p_old_check_id: input.checkId });
    if (e) fail("Reissuing the price check failed", e);
    const view = await showView(deps, ctx, today, quote, z.string().parse(data), input.occasionId);
    return refuse("ok" in view ? view : { ok: false, error, view });
  };
  // The gift's link now names another product than the one shown.
  if (!sameProduct(quote, ctx.item.url, shown)) return fresh("changed");

  const occasion = offeredOccasions(ctx, quote).find((o) => o.occasionId === input.occasionId);
  if (!occasion) return refuse({ ok: false, error: "no_occasion", noOccasion: "too_late" });
  const charge = totalOf(quote, g.payer);
  const fit = listBuyCapsForPayer(charge, g.payer, deps.settings.marginPct, shownMaxCents);
  if (typeof fit === "string" || charge > shownMaxCents) return fresh("price_changed");
  const line = budgetLine(ctx, occasion.occasionId, occasion.occasionYear, charge);
  if (line.overBudgetCents !== null && !input.overBudgetConfirmed) return fresh("needs_confirmation");

  const common = {
    p_user_id: input.userId,
    p_person_id: input.personId,
    p_occasion_id: input.occasionId,
    p_check_id: input.checkId,
    p_round: {
      occasion_year: occasion.occasionYear,
      occasion_date: occasion.occasionDate,
      ship_by_deadline: occasion.roundShipBy,
      start_date: occasion.startDate,
      late: compareDates(today(deps), roundStartDate(occasion.occasionDate, ctx.schedule)) > 0,
    },
    p_idea: ideaFields(ctx, quote, deps, line.overBudgetCents !== null),
    p_order: {
      ...moneyFields(g.payer, fit.caps[0]),
      gift_message: giftMessage,
      ship_to: dest.ship_to,
      address_source: dest.address_source,
      address_owner_id: dest.address_owner_id,
      address: dest.address,
    },
    p_now: deps.now.toISOString(),
  };
  const { data, error } =
    source.kind === "list"
      ? await c.rpc("buy_list_gift", { ...common, p_list_item_id: source.listItemId })
      : await c.rpc("buy_direct_gift", { ...common, p_source: source.kind, p_source_id: sourceId(source) });
  if (error) {
    const code = error.code === "P0001" ? refusalOfBuy(error.message) : null;
    if (code === null) throw new Error(`Buying the gift failed: ${error.message}`);
    // A direct buy's `changed` here means the idea or saved gift no longer names the product
    // priced (the quote itself was checked above): a fresh view would only fail again, one
    // counted lookup each time, so it ends here as one we can't buy, and the owner looks.
    if (code === "changed" && source.kind !== "list") return refuse({ ok: false, error: "unsupported" }, { alert: true });
    if (code === "changed" || code === "price_changed") return fresh(code);
    if (code === "busy") {
      const roundId = ctx.rounds.find((r) => r.occasion_id === input.occasionId && r.occasion_year === occasion.occasionYear)?.id;
      if (roundId && (await waitsOnBuyer(deps, roundId))) return refuse({ ok: false, error: "needs_you", roundId });
      return refuse({ ok: false, error: code });
    }
    // The page's dates no longer match the occasion: never expected, so the owner is alerted.
    if (code === "bad_dates") return refuse({ ok: false, error: code }, { alert: true });
    return refuse({ ok: false, error: code });
  }
  // Bought: from here nothing may look like a failed purchase.
  const parsed = z.object({ round_id: z.string(), lock: z.string(), order_id: z.string() }).safeParse(data);
  if (!parsed.success) {
    // The transaction committed but its answer can't be read: the tick places what's held; the owner looks.
    logEvent("list_buy.bought_unreadable", { ...ids, check_id: input.checkId, alert: true });
    return { ok: true, roundId: "", outcome: { orderId: "", title: ctx.item.name, status: "held", reason: "unconfirmed" } };
  }
  const bought = parsed.data;
  const roundIds = { ...ids, round_id: bought.round_id, order_id: bought.order_id };
  // A crash in placing leaves the order held (needs_attention/retry) for the tick, with the lease given back.
  try {
    await withLease(deps, bought.round_id, bought.lock, async () => {
      let ideaId: string | null = null;
      try {
        ideaId = await ideaOf(deps, bought.order_id);
      } catch {
        // Only the event's idea id is missing; the gift is bought and still placed.
      }
      logEvent("list_buy.bought", { ...roundIds, idea_id: ideaId, check_id: input.checkId, cents: fit.neverMoreThanCents, tax_source: rate.source });
      try {
        await saveDestination(deps, input.userId, input.personId, dest, roundIds);
      } catch (e) {
        // Never undoes the purchase. A person's address that didn't save leaves them without one,
        // so placing holds the gift for an address and the buyer is told.
        logEvent("list_buy.address_save_failed", { ...roundIds, ...errorFields(e) });
      }
      // Placed as the round screen places a gift, under the lease the transaction took.
      await placeRound(bought.round_id, bought.lock, deps);
    });
  } catch (e) {
    logEvent("list_buy.place_failed", { ...roundIds, ...errorFields(e), alert: true });
  }
  try {
    await tellCustomer(deps, bought.round_id, { round_id: bought.round_id, user_id: input.userId }, false);
  } catch (e) {
    // The tick tells them instead.
    logEvent("list_buy.tell_failed", { ...roundIds, ...errorFields(e) });
  }
  return { ok: true, roundId: bought.round_id, outcome: await orderOutcome(deps, bought.round_id, bought.order_id) };
}

// ─── the quote ──────────────────────────────────────────────────────────────

export type ListBuyQuoteInput = { userId: string; personId: string; source: GiftSource; checkId: string; shipTo: ShipTo };
export type ListBuyQuote = { ok: true; quote: ListBuyView["quote"]; neverMoreThanCents: number; taxSource: TaxSource };

/**
 * The Buy page's figures at another ship-to (T116): the price Buy showed, kept on the check, taxed
 * at the destination's rate, and the check's "never more than" re-saved for it, so Buy now holds
 * the page to what it showed (T104). No new lookup (T80): nothing is counted, called or costed.
 * Refused as `check` unless the check is this buyer's, for this gift, shown with a price, unused
 * and fresh; a typed address follows Buy now's rules (address_changed, no_address).
 */
export async function quoteGift(input: ListBuyQuoteInput, deps: ListBuyDeps): Promise<ListBuyQuote | ListBuyRefusal> {
  const ids = { user_id: input.userId, person_id: input.personId, ...sourceIds(input.source), check_id: input.checkId };
  const refuse = (r: ListBuyRefusal): ListBuyRefusal => {
    logEvent("list_buy.quote_refused", { ...ids, reason: r.error });
    return r;
  };
  const g = await gate(deps, input.userId, input.source.kind !== "list");
  if ("ok" in g) return refuse(g);
  const person = await deps.db.from("people").select("id").eq("id", input.personId).eq("user_id", input.userId).is("deleted_at", null).maybeSingle();
  if (person.error) fail("Loading the person failed", person.error);
  if (!person.data) return refuse({ ok: false, error: "not_yours" });

  const c = concierge(deps);
  const [row, minutes] = await Promise.all([
    c.from("list_buy_checks").select("user_id, source, list_item_id, source_id, used_at, created_at, shown_max_cents, price_cents, shipping_cents").eq("id", input.checkId).maybeSingle(),
    setting(deps, "list_buy_check_minutes"),
  ]);
  if (row.error) fail("Reading the price check failed", row.error);
  const k = row.data;
  const s = input.source;
  const forThis = k !== null && k.source === s.kind && (s.kind === "list" ? k.list_item_id === s.listItemId : k.source_id === sourceId(s));
  const fresh = k !== null && Date.parse(k.created_at) >= deps.now.getTime() - minutes * 60_000;
  if (!k || k.user_id !== input.userId || !forThis || !fresh || k.used_at !== null || k.shown_max_cents === null || k.price_cents === null) {
    return refuse({ ok: false, error: "check" });
  }

  if (await addressAppeared(deps, input.userId, input.personId, input.shipTo)) return refuse({ ok: false, error: "address_changed" });
  const dest = await destinationFor(deps, input.userId, input.personId, input.shipTo);
  if (!dest) return refuse({ ok: false, error: "no_address" });
  const rate = await taxRateFor(deps, input.userId, destinationPlace(dest));

  const priceCents = k.price_cents;
  const shippingCents = k.shipping_cents ?? 0;
  const { taxCents, goodsCents } = taxedAt(priceCents, shippingCents, rate.bps);
  const charge = totalOf({ goodsCents }, g.payer);
  const fit = listBuyCapsForPayer(charge, g.payer, deps.settings.marginPct, null);
  if (typeof fit === "string") return refuse({ ok: false, error: "unsupported" });

  const { error } = await c.rpc("reshow_list_buy_check", {
    p_user_id: input.userId,
    p_check_id: input.checkId,
    p_source: s.kind,
    p_source_id: sourceId(s),
    p_shown_max_cents: fit.neverMoreThanCents,
  });
  if (error) {
    const word = error.code === "P0001" ? error.message.replace(/^reshow_list_buy_check: /, "") : "";
    // Used or expired since the read above.
    if (word === "check") return refuse({ ok: false, error: "check" });
    // Anything else, too_high included, is a bug (the cap is worked out here, within the limit for
    // any rate the table holds), so it's never shown as a price change; the owner looks.
    logEvent("list_buy.reshow_failed", { ...ids, reason: word === "too_high" ? word : "error", ...errorFields(error), alert: true });
    fail("Re-saving the price shown failed", error);
  }
  logEvent("list_buy.quoted", { ...ids, tax_source: rate.source, cents: fit.neverMoreThanCents });
  return {
    ok: true,
    quote: { priceCents, shippingCents, taxCents, goodsCents, feeCents: charge - goodsCents, totalCents: charge },
    neverMoreThanCents: fit.neverMoreThanCents,
    taxSource: rate.source,
  };
}

// ─── refusals ───────────────────────────────────────────────────────────────

const SQL_REFUSALS: Record<string, ListBuyError> = {
  off: "off",
  check: "check",
  changed: "changed",
  not_yours: "not_yours",
  not_shared: "not_shared",
  bad_dates: "bad_dates",
  busy: "busy",
  arrived: "arrived",
  closed: "closed",
  generating: "generating",
  wallet: "wallet",
  past_ship_by: "past_ship_by",
  replaced: "replaced",
  price_changed: "price_changed",
  claimed: "claimed",
  already_bought: "already_bought",
  address_changed: "address_changed",
  // A fee changed since the page: the page shows the new figures, as for a price change.
  fees_changed: "price_changed",
  connect_off: "off",
  no_card: "no_card",
  // The direct buy's own (buy_direct_gift).
  gone: "gone",
  unsupported: "unsupported",
  on_list: "on_list",
};

/** buy_list_gift's or buy_direct_gift's refusal as the app's code; null for anything else, which is a bug. */
export function refusalOfBuy(message: string): ListBuyError | null {
  const m = /^buy_(list|direct)_gift: (.*)$/.exec(message);
  return m ? (SQL_REFUSALS[m[2]] ?? null) : null;
}

/** What the Buy page says for a refusal. `name`: the person's name; `occasion`: the one picked. */
export function listBuyRefusalText(r: ListBuyRefusal, o: { name: string; occasion: OccasionKind | null; direct?: boolean }): string {
  const gift = `${possessive(o.name)} ${o.occasion ? `${occasionWord(o.occasion)} ` : ""}gift`;
  const other = `${possessive(o.name)} other ${o.occasion ? `${occasionWord(o.occasion)} ` : ""}gift`;
  // `direct`: an AI idea or a saved gift, which is on no list.
  switch (r.error) {
    case "off":
      return o.direct ? "Buying here is switched off right now." : "Buying from lists is switched off right now.";
    case "not_allowed":
      return o.direct ? "Buying here isn't open to your account." : "Buying from a list isn't open to your account.";
    case "no_card":
      return "Add a card to buy this.";
    case "no_phone":
      return "Add your phone number to buy this. Stores need one for delivery.";
    case "bad_phone":
      return "Enter a valid 10-digit US phone number.";
    case "check":
      return "This price check has run out. Tap Buy again.";
    case "limit_user":
      return "You've checked a lot of prices today. Try again tomorrow.";
    case "limit_total":
      return "Price checks are busy today. Try again tomorrow.";
    case "unsupported":
      return "We can't buy from this store. Buy it on their site.";
    case "out_of_stock":
      // Not "claim it here": only some pages offer Claim, and the Buy sheet adds it on those.
      return `${r.store ?? "The store"} doesn't have this in stock to send right now. Buy it on their site.`;
    case "unavailable":
      return "We couldn't check the price just now. Tap Buy again in a few minutes.";
    case "no_occasion":
      return r.noOccasion === "none"
        ? `${o.name} has no occasions yet. Add one to buy ${o.direct ? "this" : "from this list"}.`
        : `This can't arrive in time for any of ${possessive(o.name)} occasions.`;
    case "no_address":
      return `Add ${possessive(o.name)} address to buy this.`;
    case "needs_confirmation":
      return `This is over ${possessive(o.name)} budget. Tap Buy anyway to buy it.`;
    case "gift_message_too_long":
      return "That gift note is too long.";
    case "busy":
    case "generating":
      return `We're busy with ${gift} right now. Try again in a few minutes.`;
    case "needs_you":
      return `${other} needs you first.`;
    case "arrived":
      return `${gift} has already arrived. Pick another occasion.`;
    case "closed":
    case "past_ship_by":
      return `It's too late to add to ${gift}. Pick another occasion.`;
    case "wallet":
      return `${other} was paid another way. Pick another occasion.`;
    case "replaced":
      return "Pick another occasion.";
    case "not_shared":
      return "This gift is no longer shared.";
    case "claimed":
      return "Someone else just claimed this.";
    case "already_bought":
      return "You've already bought this.";
    case "gone":
      return "This gift isn't there any more. Look again.";
    case "on_list":
      return `This gift is on ${possessive(o.name)} list now. Tap Buy again to buy it from there.`;
    case "changed":
      return o.direct ? "This gift changed. Here's the new one." : `This gift changed on ${possessive(o.name)} list. Here's the new one.`;
    case "price_changed":
      return "The price changed. Here's today's.";
    case "not_yours":
    case "bad_dates":
    case "address_changed":
      return "Something changed. Reload the page.";
    case "shown_changed":
      return "The price for where it ships changed. Check the total, then tap Buy now again.";
  }
}

// ─── the gate and what's read ───────────────────────────────────────────────

type Gate = { payer: Extract<Payer, { mode: "connect" }>; fee: FeeSheet; phone: string | null };

/**
 * Every switch on (a direct buy's own too, direct_buy_enabled), paid features, a card buyer with a
 * card (the phone is asked for on the Buy page); read as code reads settings elsewhere (T23).
 */
async function gate(deps: DbDeps, userId: string, direct = false): Promise<Gate | ListBuyRefusal> {
  const [on, ordering, connect, directOn] = await Promise.all([
    setting(deps, "list_buy_enabled"),
    setting(deps, "zinc_ordering_enabled"),
    setting(deps, "connect_enabled"),
    direct ? setting(deps, "direct_buy_enabled") : Promise.resolve(1),
  ]);
  if (on !== 1 || ordering !== 1 || connect !== 1 || directOn !== 1) return { ok: false, error: "off" };
  // As approve and replace answer it: asked to add a card while the concierge is open to them.
  if (!(await hasPaidFeatures(deps.db, userId))) return { ok: false, error: await notPaidError(deps, userId) };
  const buyer = await cardBuyer(deps, userId);
  if (buyer.mode !== "connect") return { ok: false, error: "not_allowed" };
  if (!buyer.hasCard) return { ok: false, error: "no_card" };
  // No phone yet is fine here: saving a card doesn't ask for one, so the Buy page does.
  return { payer: buyer.payer, fee: buyer.fee, phone: buyer.phone };
}

const ListItem = z.object({
  id: z.string(),
  name: z.string(),
  price_cents: z.number().int().nullable(),
  image_url: z.string().nullable(),
  product_url: z.string().nullable(),
  asin: z.string().nullable(),
});
type Item = { name: string; url: string; asin: string | null; listPriceCents: number | null; imageUrl: string | null };

type RoundRead = {
  id: string;
  occasion_id: string;
  occasion_year: number | null;
  occasion_date: CalendarDate;
  ship_by_deadline: CalendarDate;
  status: string;
  closed_at: string | null;
  budget_cents: number | null;
  locked_until: string | null;
};

type Context = {
  userId: string;
  personId: string;
  /** What's bought: the source asked for, or the list gift it is (a direct gift on their list). */
  source: GiftSource;
  item: Item;
  saved: Saved;
  occasions: { id: string; kind: OccasionKind; rule: OccasionRule }[];
  rounds: RoundRead[];
  orders: Map<string, OrderRow[]>;
  /** The budget a new round for each occasion would get (occasion_budget_cents, T73); null is no budget. */
  newRoundBudgets: Map<string, number | null>;
  schedule: Awaited<ReturnType<typeof scheduleSettings>>;
  shipTo: ListBuyView["shipTo"];
  /** The person's address as an order to them would ship (a list owner's shared one first); null when they have none. */
  recipient: Destination | null;
  now: Date;
};

type Input = { userId: string; personId: string; source: GiftSource };

/** The person (the buyer's own), the gift (readGift), occasions, rounds and addresses. */
async function readContext(deps: ListBuyDeps, input: Input): Promise<Context | ListBuyRefusal> {
  const person = await deps.db.from("people").select("id").eq("id", input.personId).eq("user_id", input.userId).is("deleted_at", null).maybeSingle();
  if (person.error) fail("Loading the person failed", person.error);
  if (!person.data) return { ok: false, error: "not_yours" };
  const gift = input.source.kind === "list" ? await readListGift(deps, input, input.source.listItemId) : await readDirectGift(deps, input, input.source);
  if ("ok" in gift) return gift;
  const { source, item, saved } = gift;

  const c = concierge(deps);
  const place = (shipTo: ShipTo) => destinationFor(deps, input.userId, input.personId, shipTo);
  const [occasions, rounds, schedule, recipient, buyer] = await Promise.all([
    c.from("occasions").select("id, kind, month, day").eq("person_id", input.personId).eq("user_id", input.userId).eq("enabled", true).is("deleted_at", null),
    c
      .from("gift_rounds")
      .select("id, occasion_id, occasion_year, occasion_date, ship_by_deadline, status, closed_at, budget_cents, locked_until")
      .eq("person_id", input.personId)
      .eq("user_id", input.userId),
    scheduleSettings(deps),
    place({ kind: "recipient" }),
    place({ kind: "buyer" }),
  ]);
  if (occasions.error) fail("Loading occasions failed", occasions.error);
  if (rounds.error) fail("Loading the person's rounds failed", rounds.error);
  if (occasions.data.length === 0) return { ok: false, error: "no_occasion", noOccasion: "none" };
  // The one budget rule a new round gets, read from the database (T73), never re-derived here.
  const newRoundBudgets = new Map(
    await Promise.all(
      occasions.data.map(async (o): Promise<[string, number | null]> => {
        const { data, error } = await c.rpc("occasion_budget_cents", { p_occasion_id: o.id });
        if (error) fail("Reading an occasion's budget failed", error);
        return [o.id, z.number().int().nullable().parse(data)];
      }),
    ),
  );
  // Where it can ship: the person's address (a list owner's shared one, or the buyer's entry), or
  // the buyer's own. Neither is fine: the page asks for one, and Buy now refuses without it.
  const shipTo: ListBuyView["shipTo"] = {
    recipient: recipient && { city: recipient.address.city, state: recipient.address.state, shared: recipient.address_source === "shared" },
    buyer: buyer && { city: buyer.address.city, state: buyer.address.state },
  };

  const orders = new Map<string, OrderRow[]>();
  await Promise.all((rounds.data as RoundRead[]).map(async (r) => orders.set(r.id, await liveOrders(deps, r.id))));
  return {
    userId: input.userId,
    personId: input.personId,
    source,
    item,
    saved,
    occasions: occasions.data.map((o) => ({ id: o.id, kind: o.kind as OccasionKind, rule: toRule(o.kind, o.month, o.day) })),
    rounds: rounds.data as RoundRead[],
    orders,
    newRoundBudgets,
    schedule,
    shipTo,
    recipient,
    now: deps.now,
  };
}

/**
 * An address typed on the page for someone who had none, while they've gained one since: the
 * person's own shippable one (another tab), a list owner's shared one, or a shippable Settings
 * address. Saving the typed one would replace it, and a shared one would ship elsewhere, so Buy
 * now is refused as a change rather than ordered or asked again.
 */
async function addressAppeared(deps: ListBuyDeps, userId: string, personId: string, shipTo: ShipTo): Promise<boolean> {
  if (shipTo.kind === "recipient" && shipTo.address) {
    const now = await recipientAddress(deps, personId);
    return now !== null && (now.source === "shared" || isShippableAddress(now.draft));
  }
  if (shipTo.kind === "buyer" && shipTo.address) {
    const now = await buyerAddress(deps, userId);
    return now !== null && isShippableAddress(now.draft);
  }
  return false;
}

function toRule(kind: string, month: number | null, day: number | null): OccasionRule {
  if (kind === "birthday" || kind === "anniversary") {
    if (month === null || day === null) throw new Error(`A ${kind} occasion has no date`);
    return { kind, month, day };
  }
  return { kind: kind as Exclude<OccasionKind, "birthday" | "anniversary"> };
}

/** `saved`: the store and product id an AI idea or saved gift was saved with (null for a list gift); a saved gift keeps no store (no `store`). */
type Saved = { store?: string | null; productId: string | null } | null;
type Gift = { source: GiftSource; item: Item; saved: Saved };

/** A gift on the list the person links to, read through the lists product (T19). */
async function readListGift(deps: ListBuyDeps, input: Input, listItemId: string): Promise<Gift | ListBuyRefusal> {
  const shared = await deps.db.schema("lists").rpc("item_shared", { p_item_id: listItemId, p_person_id: input.personId });
  if (shared.error) fail("Checking the list gift failed", shared.error);
  if (shared.data !== true) return { ok: false, error: "not_shared" };
  const holder = await deps.db.schema("lists").rpc("claim_holder", { p_item_id: listItemId, p_user_id: input.userId });
  if (holder.error) fail("Checking the gift's claim failed", holder.error);
  if (holder.data === "other") return { ok: false, error: "claimed" };
  const list = await deps.db.schema("lists").rpc("person_list", { p_person_id: input.personId });
  if (list.error) fail("Loading the person's list failed", list.error);
  const raw = z.object({ items: z.array(z.unknown()) }).nullable().parse(list.data)?.items ?? [];
  const found = raw.map((i) => ListItem.safeParse(i)).find((p) => p.success && p.data.id === listItemId);
  if (!found?.success) return { ok: false, error: "not_shared" };
  if (found.data.product_url === null) return { ok: false, error: "unsupported" };
  // On one of the buyer's live orders already, in any round (order_is_given's rule).
  if ((await orderedListItems(deps, input.userId, [listItemId])).length > 0) return { ok: false, error: "already_bought" };
  // The source asked for when it was this list gift, so the caller can tell nothing was rerouted.
  const source: GiftSource = input.source.kind === "list" && input.source.listItemId === listItemId ? input.source : { kind: "list", listItemId };
  return {
    source,
    saved: null,
    item: {
      name: found.data.name,
      url: found.data.product_url,
      asin: found.data.asin,
      // The lists product saves 0 when it knows no price.
      listPriceCents: found.data.price_cents !== null && found.data.price_cents > 0 ? found.data.price_cents : null,
      imageUrl: found.data.image_url,
    },
  };
}

/**
 * An AI idea on Gift ideas (no round, still on offer) or a saved gift, the buyer's own for this
 * person; read with the server's client, so ownership is checked here (buy_direct_gift checks it
 * again). Priced only live: no list price, so a store Zinc can only check is refused (T111,
 * owner decision A). A saved Amazon gift with no saved ASIN takes the one in its link. A product
 * on the person's linked list is that list gift, so it's bought as the list buy and claimed.
 */
async function readDirectGift(deps: ListBuyDeps, input: Input, source: Exclude<GiftSource, { kind: "list" }>): Promise<Gift | ListBuyRefusal> {
  const c = concierge(deps);
  let row: { user_id: string; person_id: string | null; name: string; url: string | null; store: string | null; productId: string | null; imageUrl: string | null } | null;
  if (source.kind === "idea") {
    const { data, error } = await c
      .from("gift_ideas")
      .select("user_id, person_id, round_id, source, status, title, retailer, product_url, retailer_product_id, image_url, arrive_by")
      .eq("id", source.ideaId)
      .maybeSingle();
    if (error) fail("Loading the idea failed", error);
    if (data && (data.user_id !== input.userId || data.person_id !== input.personId)) return { ok: false, error: "not_yours" };
    // A round's ideas are bought through the round approval; an idea run replaces Gift ideas' (gone).
    // One whose arrive-by passed has expired (T120). By the rule save_ideas deletes it with: passed
    // in every time zone, so an idea the buyer's own day still shows is never refused here.
    const expired = data?.arrive_by != null && compareDates(data.arrive_by, addDays(today(deps), -1)) < 0;
    const onOffer = data !== null && data.round_id === null && data.source === "generated" && data.status === "proposed" && !expired;
    row = onOffer
      ? { user_id: data.user_id, person_id: data.person_id, name: data.title, url: data.product_url, store: data.retailer, productId: data.retailer_product_id, imageUrl: data.image_url }
      : null;
  } else {
    const { data, error } = await c
      .from("saved_gifts")
      .select("user_id, person_id, name, product_url, retailer_product_id, image_url")
      .eq("id", source.savedGiftId)
      .maybeSingle();
    if (error) fail("Loading the saved gift failed", error);
    if (data && (data.user_id !== input.userId || data.person_id !== input.personId)) return { ok: false, error: "not_yours" };
    row = data && { user_id: data.user_id, person_id: data.person_id, name: data.name, url: data.product_url, store: null, productId: data.retailer_product_id, imageUrl: data.image_url };
  }
  if (row === null) return { ok: false, error: "gone" };
  if (row.url === null) return { ok: false, error: "unsupported" };
  const amazon = amazonLink(row.url);
  const asin = amazon ? (row.productId ?? extractAsin(amazon.pathname)) : row.productId;
  const onList = await deps.db.schema("lists").rpc("shared_item_matching", {
    p_person_id: input.personId,
    p_url: row.url,
    // PostgREST takes null for a text argument; the generated type says string.
    p_asin: (amazon ? asin : null) as string,
  });
  if (onList.error) fail("Checking the person's list failed", onList.error);
  if (typeof onList.data === "string") return readListGift(deps, input, onList.data);
  // shared_item_matching knows a link or an ASIN; another store's product can sit on the list
  // under another link to the same item (walmart.com/ip/123, walmart.com/ip/Blue-Mug/123).
  const twin = await listItemOfProduct(deps, input.personId, listGiftRoute(row.url, asin));
  if (twin !== null) return readListGift(deps, input, twin);
  return { source, saved: { ...(source.kind === "idea" ? { store: row.store } : {}), productId: row.productId }, item: { name: row.name, url: row.url, asin, listPriceCents: null, imageUrl: row.imageUrl } };
}

/** The gift on the person's linked list that is this product (same store and id, case-blind), if any. */
async function listItemOfProduct(deps: ListBuyDeps, personId: string, route: ListGiftRoute): Promise<string | null> {
  if (route.kind !== "offers" && route.kind !== "details") return null;
  const list = await deps.db.schema("lists").rpc("person_list", { p_person_id: personId });
  if (list.error) fail("Loading the person's list failed", list.error);
  const raw = z.object({ items: z.array(z.unknown()) }).nullable().parse(list.data)?.items ?? [];
  for (const i of raw) {
    const p = ListItem.safeParse(i);
    if (!p.success || p.data.product_url === null) continue;
    const r = listGiftRoute(p.data.product_url, p.data.asin);
    if (sameRouteProduct(r, route)) return p.data.id;
  }
  return null;
}

/** Two priced routes naming one product: one store (a Shopify shop its own), one id, case-blind. */
function sameRouteProduct(a: ListGiftRoute, b: ListGiftRoute): boolean {
  if ((a.kind !== "offers" && a.kind !== "details") || (b.kind !== "offers" && b.kind !== "details")) return false;
  const shop = (r: ListGiftRoute) => ("shop" in r ? r.shop : "");
  return a.retailer === b.retailer && shop(a) === shop(b) && a.productId.toLowerCase() === b.productId.toLowerCase();
}

function amazonLink(url: string): URL | null {
  try {
    const u = new URL(url);
    return isAmazonHost(u.hostname) ? u : null;
  } catch {
    return null;
  }
}

/**
 * Before any check is taken (AC-3): a gift we can't buy is refused with nothing counted or looked
 * up: a store Zinc can't order from, a link naming another product, or a store it can only check
 * when there's no list price (always, for a direct buy). So is a product already on its way to
 * this person, however it was bought (buy_list_gift and buy_direct_gift check it again, with the
 * occasion's own round).
 */
async function beforeLookup(deps: ListBuyDeps, ctx: Context, occasionId?: string): Promise<ListBuyRefusal | null> {
  const store = storeName(ctx.item.url);
  const route = listGiftRoute(ctx.item.url, ctx.item.asin);
  if (store === null || route.kind === "refused") return { ok: false, error: "unsupported" };
  if (route.kind === "check") return ctx.source.kind === "list" && ctx.item.listPriceCents !== null ? null : { ok: false, error: "unsupported" };
  // An AI idea or saved gift must be the product its link prices (buy_direct_gift checks it
  // again): otherwise every Buy now would end in `changed`, after paid lookups.
  if (ctx.saved !== null && !savedIsRouted(ctx.saved, store, route)) return { ok: false, error: "unsupported" };
  // Given for this occasion's open round counts too, delivered included (product_given's rule).
  const rounds = occasionId ? ctx.rounds.filter((r) => r.occasion_id === occasionId && r.closed_at === null).map((r) => r.id) : [];
  if (await productGiven(deps, ctx.userId, ctx.personId, [store, route.retailer], route.productId, rounds)) return { ok: false, error: "already_bought" };
  return null;
}

/** The store and id an AI idea or saved gift was saved with name the product its link routes to (store names and id case aside). */
function savedIsRouted(saved: NonNullable<Saved>, store: string, route: Extract<ListGiftRoute, { productId: string }>): boolean {
  if (saved.productId !== null && saved.productId.toLowerCase() !== route.productId.toLowerCase()) return false;
  // A saved gift keeps no store; an idea saved without one is Amazon's (storeKey).
  return saved.store === undefined || [store, route.retailer].map(storeKey).includes(storeKey(saved.store));
}

/**
 * product_given in the app: an order of the buyer's for this person and this product, given
 * (order_is_given) and either not delivered yet or in one of `roundIds`, delivered included.
 * Store names and ids compared case-blind, "walmart" and "walmart.com" as one (storeKey).
 */
async function productGiven(deps: DbDeps, userId: string, personId: string, stores: string[], productId: string, roundIds: string[]): Promise<boolean> {
  const { data, error } = await concierge(deps)
    .from("orders")
    .select("status, resolved, round_id, gift_rounds!inner(person_id), gift_ideas!inner(retailer, retailer_product_id)")
    .eq("user_id", userId)
    .eq("gift_rounds.person_id", personId)
    .not("gift_ideas.retailer_product_id", "is", null);
  if (error) fail("Loading the person's orders failed", error);
  const keys = new Set(stores.map(storeKey));
  const id = productId.toLowerCase();
  return (data ?? []).some(
    (o) =>
      isGiven(o) &&
      (o.status !== "delivered" || roundIds.includes(o.round_id)) &&
      o.gift_ideas.retailer_product_id?.toLowerCase() === id &&
      keys.has(storeKey(o.gift_ideas.retailer)),
  );
}

/** order_is_given: not failed, cancelled or refunded, or failed and not yet resolved. */
export const isGiven = (o: { status: string; resolved: boolean }) => !["failed", "cancelled", "refunded"].includes(o.status) || (o.status === "failed" && !o.resolved);

/**
 * Whether the shared list shows Buy to this buyer (AC-1, AC-2): every switch on, paid features,
 * a card buyer with a card. Reads settings and the account only; never looks a price up.
 */
export async function listBuyOpen(deps: DbDeps, userId: string): Promise<boolean> {
  return !("ok" in (await gate(deps, userId)));
}

/**
 * Whether AI ideas and saved gifts show Buy to this buyer (the direct buy): listBuyOpen's rule
 * plus direct_buy_enabled. Reads settings and the account only; never looks a price up.
 */
export async function directBuyOpen(deps: DbDeps, userId: string): Promise<boolean> {
  return !("ok" in (await gate(deps, userId, true)));
}

/** Which of these list gifts are on one of the buyer's live orders, in any round (order_is_given's rule; AC-14a). */
export async function orderedListItems(deps: DbDeps, userId: string, itemIds: string[]): Promise<string[]> {
  if (itemIds.length === 0) return [];
  const { data, error } = await concierge(deps)
    .from("orders")
    .select("status, resolved, gift_ideas!inner(list_item_id)")
    .eq("user_id", userId)
    .in("gift_ideas.list_item_id", itemIds);
  if (error) fail("Loading the gifts' orders failed", error);
  const live = (data ?? []).filter(isGiven);
  const ids = new Set(live.map((o) => o.gift_ideas.list_item_id).filter((id): id is string => id !== null));
  return itemIds.filter((id) => ids.has(id));
}

const today = (deps: { now: Date }) => deps.now.toISOString().slice(0, 10);

// ─── pricing ────────────────────────────────────────────────────────────────

type Quote = {
  priced: "live" | "list";
  /** The store's display name, saved as the idea's retailer and on the check row. */
  retailer: string;
  /** Zinc's product id; null for a store Zinc can only check. */
  productId: string | null;
  offerId: string | null;
  sellerName: string | null;
  firstParty: boolean;
  priceCents: number;
  shippingCents: number;
  taxCents: number;
  goodsCents: number;
  handlingDaysMax: number;
  deliveryDaysMin: number;
  deliveryDaysMax: number;
  imageUrl: string | null;
};

/**
 * Today's price for the gift, as the idea run prices a list gift (T82's routes). The check
 * (`checkId`) already counted one lookup; a second paid call (a store's details refused, then
 * the store check) is counted against the same daily limits before it's made, and the cost of
 * every call made is recorded, whatever the outcome. `rateBps`: the tax rate for where it ships
 * (taxRateFor). `recheck`: Buy now, where a store Zinc can only check isn't looked up again.
 */
async function priceGift(
  deps: ListBuyDeps,
  ctx: Pick<Context, "item" | "source">,
  userId: string,
  checkId: string,
  rateBps: number,
  o: { recheck?: boolean } = {},
): Promise<Quote | ListBuyRefusal> {
  const item = ctx.item;
  const no = (error: "unsupported" | "unavailable" | "limit_user" | "limit_total"): ListBuyRefusal => ({ ok: false, error });
  const retailer = storeName(item.url);
  if (retailer === null) return no("unsupported");
  const [lookupCents, amazonFreeShippingFromCents, amazonShippingCents, planned] = await Promise.all([
    setting(deps, "zinc_lookup_cents"),
    setting(deps, "amazon_free_shipping_from_cents"),
    setting(deps, "amazon_shipping_estimate_cents"),
    setting(deps, "planning_delivery_days"),
  ]);
  const build = (q: Omit<Quote, "taxCents" | "goodsCents" | "retailer">): Quote => ({ ...q, retailer, ...taxedAt(q.priceCents, q.shippingCents, rateBps) });
  const listed = (priceCents: number) =>
    build({ priced: "list", productId: null, offerId: null, sellerName: null, firstParty: false, priceCents, shippingCents: 0, handlingDaysMax: 0, deliveryDaysMin: planned, deliveryDaysMax: planned, imageUrl: item.imageUrl });
  if (o.recheck && listGiftRoute(item.url, item.asin).kind === "check") {
    return item.listPriceCents === null ? no("unsupported") : listed(item.listPriceCents);
  }

  let calls = 0;
  // Set inside `step`, so held in an object: TypeScript would narrow a plain `let` to null below.
  const stop: { limit: "limit_user" | "limit_total" | null } = { limit: null };
  const step: ZincStep = async (call) => {
    if (calls > 0) {
      const { data, error } = await concierge(deps).rpc("count_list_buy_lookup", { p_user_id: userId, p_check_id: checkId });
      if (error) fail("Counting a price lookup failed", error);
      const refused = z.enum(["user_limit", "total_limit"]).nullable().parse(data);
      if (refused !== null) {
        stop.limit = refused === "user_limit" ? "limit_user" : "limit_total";
        return "stop";
      }
    }
    calls++;
    return call();
  };
  let outcome = "priced";
  try {
    const q = await listGiftQuote(
      deps.lookup.http,
      deps.lookup.key,
      { url: item.url, asin: item.asin, listPriceCents: item.listPriceCents },
      step,
      { amazonFreeShippingFromCents, amazonShippingCents },
      new AbortController().signal,
    );
    if (q.kind === "listed") return listed(q.priceCents);
    if (q.kind === "stopped" && stop.limit !== null) {
      outcome = stop.limit;
      return no(stop.limit);
    }
    // Found, but nothing new and in stock: the store sells it, just not right now (not "can't buy from this store").
    if (q.kind === "no_offer") {
      outcome = q.kind;
      return { ok: false, error: "out_of_stock", store: STORE_WORD[q.retailer] };
    }
    if (q.kind !== "offer" || !pickOffer([q.offer])) {
      outcome = q.kind === "offer" ? "no_offer" : q.kind;
      return q.kind === "offer" ? { ok: false, error: "out_of_stock", store: retailer } : no("unsupported");
    }
    const known = q.deliveryKnown;
    return build({
      priced: "live",
      productId: q.productId,
      offerId: q.offer.offerId,
      sellerName: q.offer.sellerName,
      firstParty: q.offer.firstParty,
      priceCents: q.offer.priceCents,
      shippingCents: q.offer.shippingCents,
      handlingDaysMax: known ? q.offer.handlingDaysMax : 0,
      deliveryDaysMin: known ? q.offer.deliveryDaysMin : planned,
      deliveryDaysMax: known ? q.offer.deliveryDaysMax : planned,
      imageUrl: q.imageUrl ?? item.imageUrl,
    });
  } catch (e) {
    if (!(e instanceof ZincError)) throw e;
    // The kind only: a Shopify path holds the product handle (E6).
    outcome = `zinc_${e.kind}`;
    return no("unavailable");
  } finally {
    // Zinc reports no price per lookup, so the setting's is an estimate, as quoteFailedOrder records it.
    if (calls > 0) {
      const cost: Cost = { userId, kind: "lookup_price_check", cents: calls * lookupCents, estimated: true };
      try {
        await deps.recordCost(cost);
      } catch {
        // Bookkeeping only.
      }
    }
    if (outcome !== "priced") logEvent("list_buy.lookup", { user_id: userId, ...sourceIds(ctx.source), reason: outcome, lookups: calls });
  }
}

/** What the gift costs this buyer: the whole card charge. */
const totalOf = (q: Pick<Quote, "goodsCents">, payer: Gate["payer"]) => chargeCents(q.goodsCents, payer.fees);

/** A price taxed at a rate: Buy's lookup and the quote's re-pricing work it out the same way. */
function taxedAt(priceCents: number, shippingCents: number, rateBps: number): { taxCents: number; goodsCents: number } {
  const taxCents = taxCentsAt(priceCents, rateBps);
  return { taxCents, goodsCents: priceCents + shippingCents + taxCents };
}

// ─── the view ───────────────────────────────────────────────────────────────

/** The occasions this quote can reach (AC-4), nearest first. */
function offeredOccasions(ctx: Context, q: Quote) {
  return listBuyOccasions({
    occasions: ctx.occasions.map((o) => ({ ...o.rule, id: o.id })),
    existing: ctx.rounds.map((r) => ({
      occasionId: r.occasion_id,
      occasionYear: r.occasion_year,
      occasionDate: r.occasion_date,
      shipByDeadline: r.ship_by_deadline,
      status: r.status,
      closedAt: r.closed_at,
    })),
    delivery: { handlingDaysMax: q.handlingDaysMax, deliveryDaysMax: q.deliveryDaysMax },
    today: today(ctx),
    s: ctx.schedule,
  });
}

function roundFor(ctx: Context, occasionId: string, year: number): RoundRead | undefined {
  return ctx.rounds.find((r) => r.occasion_id === occasionId && r.occasion_year === year);
}

/** The occasion's budget line with this gift's charge (AC-13): the round's budget, else the budget a new round would get (T73). */
function budgetLine(ctx: Context, occasionId: string, year: number, chargeCents: number): Pick<ListBuyOccasionView, "budget" | "overBudgetCents"> {
  const round = roundFor(ctx, occasionId, year);
  const budgetCents = round ? round.budget_cents : (ctx.newRoundBudgets.get(occasionId) ?? null);
  if (budgetCents === null) return { budget: null, overBudgetCents: null };
  // What the round's gifts hold now, at what they hold (committedSpendCents).
  const orderedCents = round ? committedSpendCents((ctx.orders.get(round.id) ?? []).map(asCommitted)) : 0;
  const over = orderedCents + chargeCents - budgetCents;
  return { budget: { budgetCents, orderedCents }, overBudgetCents: over > 0 ? over : null };
}

/** Why Buy now can't be used on this round now (AC-6), as buy_list_gift would refuse it. */
function blockedOf(ctx: Context, round: RoundRead | undefined): ListBuyOccasionView["blocked"] {
  if (!round) return null;
  if (round.status === "generating") return "generating";
  const orders = ctx.orders.get(round.id) ?? [];
  if (orders.some(needsBuyer)) return "needs_you";
  if (orders.some((o) => IN_FLIGHT.includes(o.status))) return "busy";
  if (round.locked_until !== null && Date.parse(round.locked_until) >= ctx.now.getTime()) return "busy";
  // A live wallet order: a round never mixes how it's paid (order_is_given; liveOrders already leaves out the rest).
  if (orders.some((o) => o.funding_mode !== "connect" && o.status !== "refunded")) return "wallet";
  return null;
}

/** buy_list_gift refuses these as busy: a gift held, being placed or unconfirmed (owner decision A). */
const IN_FLIGHT = ["held", "placing", "unconfirmed"];

/**
 * Held for something only the buyer can fix (the holds they're emailed about: funds, setup, an
 * address), so the page sends them to the round. A pause, a retry or a gift being placed is ours:
 * "busy, try again".
 */
const needsBuyer = (o: OrderRow) => o.status === "held" && o.hold_reason !== null && BUYER_HOLDS.includes(o.hold_reason);
/** The hold reasons the buyer is emailed about (orders.hold_reason allows no "unconfirmed"; that's a status). */
const BUYER_HOLDS: readonly string[] = ["funds", "setup", "address"];

async function waitsOnBuyer(deps: ListBuyDeps, roundId: string): Promise<boolean> {
  return (await liveOrders(deps, roundId)).some(needsBuyer);
}

/**
 * Why a check Buy now couldn't use was refused: bought with already; busy only while another tap
 * really is buying (one of the person's rounds holds its lease now); otherwise spent or stale.
 */
async function whyCheckRefused(
  deps: ListBuyDeps,
  input: { userId: string; personId: string; source: GiftSource; checkId: string },
): Promise<"check" | "busy" | "already_bought"> {
  const { data, error } = await concierge(deps).from("list_buy_checks").select("user_id, list_item_id, source, source_id, bought_at").eq("id", input.checkId).maybeSingle();
  if (error) fail("Reading the price check failed", error);
  const s = input.source;
  const forThis = data !== null && data.source === s.kind && (s.kind === "list" ? data.list_item_id === s.listItemId : data.source_id === sourceId(s));
  if (!data || data.user_id !== input.userId || !forThis) return "check";
  if (data.bought_at !== null) return "already_bought";
  const leased = await concierge(deps)
    .from("gift_rounds")
    .select("id")
    .eq("person_id", input.personId)
    .eq("user_id", input.userId)
    .gte("locked_until", deps.now.toISOString())
    .limit(1);
  if (leased.error) fail("Reading the person's rounds failed", leased.error);
  return leased.data.length > 0 ? "busy" : "check";
}

/**
 * The gift Buy now priced is the one the page showed: the same store, and the same product id
 * when both were priced live, else the same link (as buy_list_gift checks it).
 */
function sameProduct(q: Quote, url: string, shown: { retailer: string | null; retailer_product_id: string | null; product_url: string | null }): boolean {
  if (q.retailer !== shown.retailer) return false;
  if (q.productId !== null && shown.retailer_product_id !== null) return q.productId === shown.retailer_product_id;
  return url === shown.product_url;
}

/** The view for this quote on `checkId`, whose M is saved now (set once; the same figures again change nothing). */
async function showView(deps: ListBuyDeps, ctx: Context, g: Gate, q: Quote, checkId: string, wanted: string | undefined): Promise<ListBuyView | ListBuyRefusal> {
  const offered = offeredOccasions(ctx, q);
  if (offered.length === 0) return { ok: false, error: "no_occasion", noOccasion: "too_late" };
  const charge = totalOf(q, g.payer);
  const fit = listBuyCapsForPayer(charge, g.payer, deps.settings.marginPct, null);
  if (typeof fit === "string") return { ok: false, error: "unsupported" };
  const { error } = await concierge(deps).rpc("show_list_buy_check", {
    p_user_id: ctx.userId,
    p_check_id: checkId,
    p_shown_max_cents: fit.neverMoreThanCents,
    p_retailer: q.retailer,
    // PostgREST takes null for a text argument; the generated type says string.
    p_retailer_product_id: q.productId as string,
    p_product_url: ctx.item.url,
    // Kept so another ship-to can be priced from it without a new paid lookup (T80).
    p_price_cents: q.priceCents,
    p_shipping_cents: q.shippingCents,
  });
  if (error) fail("Saving the price shown failed", error);
  const occasions = offered.map((o): ListBuyOccasionView => {
    const round = roundFor(ctx, o.occasionId, o.occasionYear);
    return {
      occasionId: o.occasionId,
      kind: ctx.occasions.find((x) => x.id === o.occasionId)!.kind,
      occasionDate: o.occasionDate,
      roundId: round?.id ?? null,
      firstGift: !round || (ctx.orders.get(round.id) ?? []).length === 0,
      blocked: blockedOf(ctx, round),
      ...budgetLine(ctx, o.occasionId, o.occasionYear, charge),
    };
  });
  const chosen = occasions.find((o) => o.occasionId === wanted) ?? occasions[0];
  return {
    checkId,
    gift: {
      source: ctx.source,
      title: ctx.item.name,
      store: q.retailer,
      imageUrl: q.imageUrl,
      productUrl: ctx.item.url,
      priced: q.priced,
      arriveBy: arriveBy(today(ctx), q.handlingDaysMax, q.deliveryDaysMax),
    },
    quote: { priceCents: q.priceCents, shippingCents: q.shippingCents, taxCents: q.taxCents, goodsCents: q.goodsCents, feeCents: charge - q.goodsCents, totalCents: charge },
    fee: g.fee,
    neverMoreThanCents: fit.neverMoreThanCents,
    occasions,
    occasionId: chosen.occasionId,
    budget: chosen.budget,
    overBudgetCents: chosen.overBudgetCents,
    shipTo: ctx.shipTo,
    needsPhone: g.phone === null,
  };
}

/**
 * The gift as buy_list_gift or buy_direct_gift saves it on the round: today's quote, every field
 * (AC-9). A direct gift has no reason: it's neither on their list nor the AI's pick for a round.
 */
function ideaFields(ctx: Context, q: Quote, deps: ListBuyDeps, overBudget: boolean) {
  return {
    title: ctx.item.name,
    retailer: q.retailer,
    product_url: ctx.item.url,
    image_url: q.imageUrl,
    retailer_product_id: q.productId,
    offer_id: q.offerId,
    seller_name: q.sellerName,
    first_party: q.firstParty,
    price_cents: q.priceCents,
    est_shipping_cents: q.shippingCents,
    est_tax_cents: q.taxCents,
    // The wallet-style total (goods plus the order fee) every idea keeps; a card buyer's charge comes from goods_cents.
    est_total_cents: q.goodsCents + deps.settings.feeCents,
    goods_cents: q.goodsCents,
    handling_days_max: q.handlingDaysMax,
    delivery_days_min: q.deliveryDaysMin,
    delivery_days_max: q.deliveryDaysMax,
    arrive_by: arriveBy(today(deps), q.handlingDaysMax, q.deliveryDaysMax),
    reason: ctx.source.kind === "list" ? ON_THEIR_LIST : null,
    over_budget: overBudget,
  };
}

async function checkRow(deps: ListBuyDeps, checkId: string): Promise<{ retailer: string | null; retailer_product_id: string | null; product_url: string | null }> {
  const { data, error } = await concierge(deps).from("list_buy_checks").select("retailer, retailer_product_id, product_url").eq("id", checkId).single();
  if (error) fail("Reading the price check failed", error);
  return data;
}

async function ideaOf(deps: ListBuyDeps, orderId: string): Promise<string | null> {
  const { data, error } = await concierge(deps).from("orders").select("idea_id").eq("id", orderId).maybeSingle();
  if (error) fail("Reading the new order failed", error);
  return data?.idea_id ?? null;
}
