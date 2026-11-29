// Saving, reading, replacing and removing the buyer's card, on Stripe's own card page.
// Saving a card never buys anything: the buyer taps Buy afterwards. The database side is
// SQL under the account lock (start_card_visit, save_card, remove_card); this file makes
// the Stripe calls around it. Stripe gets our user id only, never a name, email or phone
// (T42). Logs carry ids we own and codes only: no customer or card id (E6).
import { z } from "zod";
import { errorFields, logEvent } from "@/lib/log";
import { normalizePhone } from "../zinc/connect";
import type { DbDeps } from "../zinc/types";
import { readPayer, type Payer } from "../purchase/payer";
import { hasPaidFeatures } from "../paid-features";
import { APP_DOMAIN, APP_NAME } from "@/lib/brand";
import { EMAIL_LOGO_URL } from "@/lib/email-layout";
import { StripeError, stripeCall } from "./client";
import type { StripeHttp } from "./client";

export type CardDeps = DbDeps & { stripe: StripeHttp; siteUrl: string };

/**
 * Where a card visit starts, and so where Stripe's page sends the buyer back: a gift (its round,
 * ideas or failed order), Settings, Give, or a person's page or Gift ideas. Only our own pages
 * and ids: nothing the buyer types becomes a URL.
 */
export type CardFrom =
  | { roundId: string; ideaIds: string[]; failedOrderId?: string }
  | "settings"
  | { kind: "give" }
  | { kind: "person"; personId: string }
  | { kind: "ideas"; personId: string };

type GiftFrom = Extract<CardFrom, { roundId: string }>;
type PersonFrom = Extract<CardFrom, { personId: string }>;

/**
 * Shown on Stripe's page above its button: when we charge, how the amount is set, and that saving
 * a card buys nothing. Wording approved by the owner with the card screens' mock-ups (2026-11-27).
 */
export const CARD_CONSENT_TEXT =
  "GiftsAF keeps this card to buy gifts you approve. We charge it only when you tap Buy now or Buy again, or on an auto-buy date we emailed you about. " +
  "Each charge is for one gift: its price, shipping and tax, plus the GiftsAF fee. It's never more than the “Most you’ll pay” we showed you. " +
  "Saving a card doesn’t buy anything. You can remove it anytime in Settings. Charges show as GIFTSAF.";

/**
 * Stripe's card page in GiftsAF's look, per visit (the owner asked for it as on-brand as Stripe
 * allows). The icon and logo are the gift-tag art the site already serves as PNGs (/brand-icon.png
 * and the email logo; Stripe takes only URLs ending in an image extension), always from the production domain: Stripe fetches them, and it can't reach a
 * local or protected preview URL. Teal is the light theme's --primary; Stripe's "default" font is
 * the system font stack, like ours.
 */
// The colours copy the light theme's tokens in app/globals.css (button: `--primary`, 175 77% 26%,
// as lib/email-layout.ts's TEAL; page: `--background`, white): Stripe's page takes hex only.
const BRANDING = {
  display_name: APP_NAME,
  icon: { type: "url", url: `https://${APP_DOMAIN}/brand-icon.png` },
  logo: { type: "url", url: EMAIL_LOGO_URL },
  button_color: "#0f766e",
  background_color: "#ffffff",
  border_style: "rounded",
  font_family: "default",
};

/** Where Stripe sends the buyer back, finished or cancelled. Stripe fills in the session id. */
const RETURN_PATH = "/rounds/card/return?session_id={CHECKOUT_SESSION_ID}";
const SETTINGS_PATH = "/settings/paying";

// Stripe session ids: cs_test_… or cs_live_…, letters, digits and underscores.
const SESSION_ID = /^cs_[A-Za-z0-9_]{1,250}$/;

function fail(what: string, error: { message: string }): never {
  throw new Error(`${what}: ${error.message}`);
}

async function settingInt(d: DbDeps, key: string): Promise<number> {
  const { data, error } = await d.db.schema("concierge").rpc("setting_int", { p_key: key });
  if (error) fail(`Reading setting ${key} failed`, error);
  if (typeof data !== "number") throw new Error(`Setting ${key} is missing.`);
  return data;
}

type CardAccount = { buyer_phone: string | null; stripe_customer_id: string | null; stripe_payment_method_id: string | null };

async function readAccount(d: DbDeps, userId: string): Promise<CardAccount> {
  const { data, error } = await d.db
    .schema("concierge")
    .from("accounts")
    .select("buyer_phone, stripe_customer_id, stripe_payment_method_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) fail("Reading the account failed", error);
  return data ?? { buyer_phone: null, stripe_customer_id: null, stripe_payment_method_id: null };
}

const Customer = z.object({ id: z.string().min(1) });
const Session = z.object({ id: z.string().min(1), url: z.string().url() });

// The idempotency key makes two tabs starting at once get the same customer (T42: one per buyer).
async function createCustomer(h: StripeHttp, userId: string): Promise<string> {
  const c = await stripeCall(h, "POST", "/v1/customers", Customer, {
    op: "create_customer",
    body: { metadata: { user_id: userId } },
    idempotencyKey: `customer-${userId}`,
  });
  return c.id;
}

/**
 * The buyer's Stripe customer: the account's, else a new one saved on the account at once, before
 * anything else can fail, and only while it has none (T42: one per buyer, even after Stripe's
 * 24-hour idempotency window). If another start saved one first, that one is used.
 */
async function customerFor(d: CardDeps, userId: string, saved: string | null): Promise<string> {
  if (saved) return saved;
  const created = await createCustomer(d.stripe, userId);
  const accounts = d.db.schema("concierge").from("accounts");
  const row = await accounts.upsert({ user_id: userId }, { onConflict: "user_id", ignoreDuplicates: true });
  if (row.error) fail("Creating the account failed", row.error);
  const set = await accounts.update({ stripe_customer_id: created }).eq("user_id", userId).is("stripe_customer_id", null);
  if (set.error) fail("Saving the customer failed", set.error);
  const held = (await readAccount(d, userId)).stripe_customer_id;
  if (!held) throw new Error("The account has no customer after saving one.");
  // Ours is left unused at Stripe, empty; no ids are logged (E6).
  if (held !== created) logEvent("card.customer_raced", { user_id: userId });
  return held;
}

/** The Checkout Session we ask Stripe for: setup mode, cards only, our consent text and branding. */
export function checkoutSessionBody(customer: string, siteUrl: string) {
  const back = `${siteUrl}${RETURN_PATH}`;
  return {
    mode: "setup",
    customer,
    currency: "usd",
    // Card only: no Link or other wallets, and no customer_update, so Stripe keeps as little as it can (T42).
    payment_method_types: ["card"],
    success_url: back,
    cancel_url: back,
    custom_text: { submit: { message: CARD_CONSENT_TEXT } },
    branding_settings: BRANDING,
  };
}

const uuidList = z.array(z.string().uuid());

/**
 * Whether the round, ideas and failed order the buyer comes back to are theirs, checked before any
 * Stripe call. start_card_session checks the same again under the account lock.
 */
async function ownsTarget(d: DbDeps, userId: string, from: GiftFrom): Promise<boolean> {
  const ids = uuidList.safeParse([from.roundId, ...from.ideaIds, ...(from.failedOrderId ? [from.failedOrderId] : [])]);
  if (!ids.success) return false;
  const db = d.db.schema("concierge");
  const round = await db.from("gift_rounds").select("id").eq("id", from.roundId).eq("user_id", userId).maybeSingle();
  if (round.error) fail("Reading the round failed", round.error);
  if (!round.data) return false;
  if (from.failedOrderId) {
    const order = await db
      .from("orders")
      .select("id")
      .eq("id", from.failedOrderId)
      .eq("user_id", userId)
      .eq("round_id", from.roundId)
      .maybeSingle();
    if (order.error) fail("Reading the order failed", order.error);
    if (!order.data) return false;
  }
  const wanted = new Set(from.ideaIds);
  if (wanted.size === 0) return true;
  const ideas = await db.from("gift_ideas").select("id").in("id", [...wanted]).eq("user_id", userId).eq("round_id", from.roundId);
  if (ideas.error) fail("Reading the ideas failed", ideas.error);
  return (ideas.data ?? []).length === wanted.size;
}

/** Whether the person a visit comes back to is the buyer's own, not deleted; start_card_visit checks it again. */
async function ownsPerson(d: DbDeps, userId: string, from: PersonFrom): Promise<boolean> {
  if (!z.string().uuid().safeParse(from.personId).success) return false;
  const { data, error } = await d.db
    .from("people")
    .select("id")
    .eq("id", from.personId)
    .eq("user_id", userId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) fail("Reading the person failed", error);
  return data !== null;
}

/** The stored return target for a visit that didn't start from a gift. */
function returnTarget(from: Exclude<CardFrom, GiftFrom>): { kind: "give" | "settings" | "person" | "ideas"; personId: string | null } {
  if (from === "settings") return { kind: "settings", personId: null };
  return { kind: from.kind, personId: "personId" in from ? from.personId : null };
}

/**
 * Whether this account may save a card: the concierge is open (concierge_open), or it already has
 * paid features (the admin flag, or a card to replace). startCardSession refuses otherwise, and
 * Settings shows its card screens only when this is true, so nobody sees an Add a card that
 * would be refused. Card payments paused (connect_enabled) is left out on purpose: the screens
 * still show then, with Add a card and Replace hidden (cardBuyer's `on`) and Remove kept, and
 * startCardSession checks it first.
 */
export async function cardVisitAllowed(d: DbDeps, userId: string): Promise<boolean> {
  return (await settingInt(d, "concierge_open")) === 1 || (await hasPaidFeatures(d.db, userId));
}

/**
 * Approved card gifts still waiting to be ordered (held): each needs a card again once the card
 * is removed, so Remove's confirm counts them. Service role: it reads across rounds.
 */
export async function waitingCardGifts(db: DbDeps["db"], userId: string): Promise<number> {
  const { count, error } = await db
    .schema("concierge")
    .from("orders")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("funding_mode", "connect")
    .eq("status", "held");
  if (error) fail("Counting the waiting card gifts failed", error);
  return count ?? 0;
}

/**
 * What the Add a card prompts on Give, a person's page and Gift ideas show: "add" for a card buyer
 * with no card and no paid features, while a card visit would be allowed (cardVisitAllowed);
 * "paused" for the same buyer while card payments are paused (connect_enabled), when no Add a
 * card is offered anywhere; null otherwise, so the screens stay as they were (a wallet buyer, an
 * admin-flag account, one with a card, or the concierge not open to them).
 */
export async function addCardState(d: DbDeps, userId: string): Promise<"add" | "paused" | null> {
  const [account, paid, open, connect] = await Promise.all([
    d.db.schema("concierge").from("accounts").select("funding_mode, stripe_payment_method_id").eq("user_id", userId).maybeSingle(),
    hasPaidFeatures(d.db, userId),
    settingInt(d, "concierge_open"),
    settingInt(d, "connect_enabled"),
  ]);
  if (account.error) fail("Reading the account failed", account.error);
  // No account row pays by card, the column's default (as readPayer reads it).
  if ((account.data?.funding_mode ?? "connect") !== "connect" || account.data?.stripe_payment_method_id) return null;
  // cardVisitAllowed (open, or paid features) for an account without paid features: open.
  if (paid || open !== 1) return null;
  return connect === 1 ? "add" : "paused";
}

/**
 * Leaves for Stripe's card page. "off" while connect_enabled isn't 1, and while the concierge isn't
 * open (concierge_open) to an account without paid features: a saved card turns paid features on,
 * so until it opens only accounts that already have them (the admin flag, or a card to replace)
 * may save one, and closing it stops newcomers adding one. "not_yours" when the round, ideas,
 * failed order or person it comes back to aren't this buyer's. "limit" past the day's visits
 * (card_sessions_per_day for the account, card_sessions_per_day_total for everyone): each visit
 * reserves its place under a lock before any Stripe call, so parallel taps can't all get through
 * (card testing). A refused visit takes no place. No phone is asked for: the Buy page asks for
 * one when there's a card and none is saved, since Zinc needs it only on an order.
 */
export async function startCardSession(d: CardDeps, i: { userId: string; from: CardFrom }): Promise<{ url: string } | "off" | "not_yours" | "limit"> {
  if ((await settingInt(d, "connect_enabled")) !== 1) return "off";
  if (!(await cardVisitAllowed(d, i.userId))) {
    logEvent("card.session_refused", { user_id: i.userId, reason: "closed" });
    return "off";
  }

  const gift = typeof i.from === "object" && "roundId" in i.from ? i.from : null;
  const back = gift ? null : returnTarget(i.from as Exclude<CardFrom, GiftFrom>);
  if (gift && !(await ownsTarget(d, i.userId, gift))) return "not_yours";
  if (typeof i.from === "object" && "personId" in i.from && !(await ownsPerson(d, i.userId, i.from))) return "not_yours";

  const place = await d.db.schema("concierge").rpc("reserve_card_session", { p_user_id: i.userId });
  if (place.error) fail("Reserving the card visit failed", place.error);
  if (place.data === "user_limit" || place.data === "total_limit") {
    // Everyone's cap reached stops card saving for all until midnight UTC: the owner is alerted
    // (runbook: operations.md > Daily spend limits). One account's is the cap working.
    const total = place.data === "total_limit";
    logEvent("card.session_refused", { user_id: i.userId, reason: "limit", limit: total ? "total" : "user", ...(total ? { alert: true } : {}) });
    return "limit";
  }
  if (place.data !== "ok") throw new Error(`reserve_card_session returned ${String(place.data)}.`);

  const account = await readAccount(d, i.userId);
  const customer = await customerFor(d, i.userId, account.stripe_customer_id);
  const session = await stripeCall(d.stripe, "POST", "/v1/checkout/sessions", Session, {
    op: "create_session",
    body: checkoutSessionBody(customer, d.siteUrl),
  });

  const { data, error } = await d.db.schema("concierge").rpc("start_card_visit", {
    p_user_id: i.userId,
    p_session_id: session.id,
    p_customer: customer,
    p_return_kind: back?.kind ?? null,
    p_return_person_id: back?.personId ?? null,
    p_round_id: gift?.roundId ?? null,
    p_idea_ids: gift ? gift.ideaIds : null,
    p_failed_order_id: gift?.failedOrderId ?? null,
    // The generated types mark every argument required; the SQL takes nulls for the ones a visit hasn't.
  } as never);
  if (error) fail("Starting the card visit failed", error);
  if (data === "not_yours") return "not_yours";
  // The account's customer changed under us: only a second customer for one buyer does that.
  if (data !== "ok") throw new Error(`start_card_visit returned ${String(data)}.`);

  logEvent("card.session_started", { user_id: i.userId, round_id: gift?.roundId ?? null });
  return { url: session.url };
}

const SessionBack = z.object({
  id: z.string(),
  status: z.string(),
  mode: z.string(),
  livemode: z.boolean(),
  customer: z.string().nullable(),
  setup_intent: z
    .object({ id: z.string(), status: z.string(), usage: z.string(), payment_method: z.string().nullable() })
    .nullable(),
});

type VisitRow = {
  user_id: string;
  stripe_customer_id: string;
  round_id: string | null;
  idea_ids: string[] | null;
  failed_order_id: string | null;
  return_kind: string | null;
  return_person_id: string | null;
  used_at: string | null;
};

/**
 * Where the buyer goes back to, from what we stored when they left; never from the request. Give
 * says the card is saved, once (?card=saved). A person removed meanwhile sends them to Give.
 */
function backTo(row: VisitRow, saved: boolean): string {
  if (row.return_kind === "give") return saved ? "/give?card=saved" : "/give";
  if (row.return_kind === "person" || row.return_kind === "ideas") {
    if (!row.return_person_id) return "/give";
    return `/people/${row.return_person_id}${row.return_kind === "ideas" ? "/ideas" : ""}`;
  }
  if (!row.round_id) return SETTINGS_PATH;
  if (row.failed_order_id) return `/rounds/${row.round_id}/fix/${row.failed_order_id}`;
  if (row.idea_ids?.length) return `/rounds/${row.round_id}/buy?ideas=${row.idea_ids.join(",")}`;
  return `/rounds/${row.round_id}`;
}

/**
 * Back from Stripe's page. Saves the card only when Stripe says the visit is complete, in setup
 * mode and our key's mode, for the customer we stored, with a card set up for later charges, and
 * save_card agrees (this buyer's visit, used once, not older than card_session_minutes).
 * A visit Stripe hasn't completed (the buyer cancelled) saves nothing and goes back too.
 */
export async function finishCardSession(
  d: CardDeps,
  i: { userId: string; sessionId: string },
): Promise<{ status: "saved" | "cancelled"; backTo: string } | "used" | "not_yours"> {
  const refuse = <T extends "used" | "not_yours">(reason: T, why: string): T => {
    logEvent("card.return_refused", { user_id: i.userId, reason, why });
    return reason;
  };
  if (!SESSION_ID.test(i.sessionId)) return refuse("not_yours", "bad_id");
  const { data: row, error } = await d.db
    .schema("concierge")
    .from("card_sessions")
    .select("user_id, stripe_customer_id, round_id, idea_ids, failed_order_id, return_kind, return_person_id, used_at")
    .eq("stripe_session_id", i.sessionId)
    .maybeSingle();
  if (error) fail("Reading the card visit failed", error);
  if (!row || row.user_id !== i.userId) return refuse("not_yours", "visit");
  if (row.used_at) return refuse("used", "visit");
  // A person removed while the buyer was on Stripe's page (deleted_at set) goes back to Give, as a gone one does.
  if (row.return_person_id && !(await ownsPerson(d, i.userId, { kind: "person", personId: row.return_person_id }))) {
    row.return_person_id = null;
  }

  let session: z.infer<typeof SessionBack>;
  try {
    session = await stripeCall(d.stripe, "GET", `/v1/checkout/sessions/${encodeURIComponent(i.sessionId)}`, SessionBack, {
      op: "read_session",
      query: { "expand[]": "setup_intent" },
    });
  } catch (e) {
    if (e instanceof StripeError && e.status === 404) return refuse("not_yours", "stripe_missing");
    throw e;
  }
  if (session.mode !== "setup" || session.livemode !== (d.stripe.mode === "live")) return refuse("not_yours", "mode");
  if (session.customer !== row.stripe_customer_id) return refuse("not_yours", "customer");
  const si = session.setup_intent;
  if (session.status !== "complete" || !si || si.status !== "succeeded" || !si.payment_method) {
    return { status: "cancelled", backTo: backTo(row, false) };
  }
  // Zinc charges the card later, without the buyer there.
  if (si.usage !== "off_session") return refuse("not_yours", "usage");

  const saved = await d.db.schema("concierge").rpc("save_card", {
    p_user_id: i.userId,
    p_session_id: i.sessionId,
    p_customer: session.customer,
    p_payment_method: si.payment_method,
  });
  if (saved.error) fail("Saving the card failed", saved.error);
  if (saved.data === "used" || saved.data === "not_yours") return refuse(saved.data, "save_card");
  if (saved.data !== "ok") throw new Error(`save_card returned ${String(saved.data)}.`);

  logEvent("card.saved", { user_id: i.userId, round_id: row.round_id });
  await detachOthers(d, i.userId, session.customer, si.payment_method);
  return { status: "saved", backTo: backTo(row, true) };
}

const CardList = z.object({ data: z.array(z.object({ id: z.string() })), has_more: z.boolean() });

/**
 * Detaches the customer's cards except `keep` and any a placing or unconfirmed order was sent
 * on, so Zinc can still capture its hold; those go at the next Remove or Replace. False when
 * any detach (or the listing) failed: logged as card.detach_failed, not an alert.
 */
async function detachOthers(d: CardDeps, userId: string, customer: string, keep: string | null): Promise<boolean> {
  const { data: inFlight, error } = await d.db
    .schema("concierge")
    .from("orders")
    .select("payment_method_id")
    .eq("user_id", userId)
    .in("status", ["placing", "unconfirmed"])
    .not("payment_method_id", "is", null);
  if (error) fail("Reading orders in flight failed", error);
  const kept = new Set<string>([...(keep ? [keep] : []), ...(inFlight ?? []).map((o) => o.payment_method_id as string)]);

  let cards: string[];
  try {
    const list = await stripeCall(d.stripe, "GET", `/v1/customers/${encodeURIComponent(customer)}/payment_methods`, CardList, {
      op: "list_cards",
      query: { type: "card", limit: "100" },
    });
    cards = list.data.map((c) => c.id);
  } catch (e) {
    logEvent("card.detach_failed", { user_id: userId, step: "list", ...errorFields(e) });
    return false;
  }

  let ok = true;
  for (const pm of cards.filter((c) => !kept.has(c))) {
    try {
      await stripeCall(d.stripe, "POST", `/v1/payment_methods/${encodeURIComponent(pm)}/detach`, z.object({ id: z.string() }), {
        op: "detach_card",
      });
    } catch (e) {
      ok = false;
      logEvent("card.detach_failed", { user_id: userId, step: "detach", ...errorFields(e) });
    }
  }
  return ok;
}

/**
 * Settings > Remove. "placing" while an order is being sent (nothing changes, no Stripe call).
 * Otherwise the database forgets the card first, then the cards are detached at Stripe;
 * "detach_failed" when one couldn't be (the card is already removed on our side).
 */
export async function removeCard(d: CardDeps, userId: string): Promise<"ok" | "placing" | "detach_failed"> {
  const { data, error } = await d.db.schema("concierge").rpc("remove_card", { p_user_id: userId });
  if (error) fail("Removing the card failed", error);
  if (data === "placing") return "placing";
  if (data !== "ok") throw new Error(`remove_card returned ${String(data)}.`);
  logEvent("card.removed", { user_id: userId });
  const { stripe_customer_id: customer } = await readAccount(d, userId);
  if (!customer) return "ok";
  return (await detachOthers(d, userId, customer, null)) ? "ok" : "detach_failed";
}

const PaymentMethod = z.object({ card: z.object({ brand: z.string(), last4: z.string() }).nullish() });

/** The saved card's brand and last four, read live from Stripe for Settings; nothing card-related is stored. */
export async function savedCard(d: CardDeps, userId: string): Promise<{ brand: string; last4: string } | null> {
  const { stripe_payment_method_id: pm } = await readAccount(d, userId);
  if (!pm) return null;
  const out = await stripeCall(d.stripe, "GET", `/v1/payment_methods/${encodeURIComponent(pm)}`, PaymentMethod, { op: "read_card" });
  return out.card ? { brand: out.card.brand, last4: out.card.last4 } : null;
}

/** What the GiftsAF fee's (i) breakdown shows: today's settings, labels included (T23). */
export type FeeSheet = {
  label: string;
  pricingNote: string;
  zincFeeCents: number;
  aiCents: number;
  runningCents: number;
  cardFeeBps: number;
  cardFeeFixedCents: number;
};

/**
 * How this buyer pays, for the buy, fix and Settings screens. A wallet buyer gets today's
 * screens. A card buyer (no account row included, as readPayer reads it): whether paying by card is on (connect_enabled),
 * whether a card and a phone are saved (never the card's details, which only Settings reads live
 * from Stripe), the fee inputs the budget math uses, and the (i) breakdown.
 */
export type CardBuyer =
  | { mode: "zinc_wallet" }
  | { mode: "connect"; on: boolean; hasCard: boolean; phone: string | null; payer: Extract<Payer, { mode: "connect" }>; fee: FeeSheet };

async function settingText(d: DbDeps, key: string): Promise<string> {
  const { data, error } = await d.db.schema("concierge").from("app_settings").select("value").eq("key", key).maybeSingle();
  if (error) fail(`Reading setting ${key} failed`, error);
  if (typeof data?.value !== "string") throw new Error(`Setting ${key} is missing.`);
  return data.value;
}

/** Reads with the service role: the card columns aren't readable by the buyer's own client. */
export async function cardBuyer(d: DbDeps, userId: string): Promise<CardBuyer> {
  const payer = await readPayer(d, userId);
  if (payer.mode !== "connect") return { mode: "zinc_wallet" };
  const [account, on, aiCents, runningCents, label, pricingNote] = await Promise.all([
    readAccount(d, userId),
    settingInt(d, "connect_enabled"),
    settingInt(d, "fee_part_ai_cents"),
    settingInt(d, "fee_part_running_cents"),
    settingText(d, "fee_label"),
    settingText(d, "fee_pricing_note"),
  ]);
  return {
    mode: "connect",
    on: on === 1,
    hasCard: account.stripe_payment_method_id !== null,
    phone: account.buyer_phone,
    payer,
    fee: {
      label,
      pricingNote,
      zincFeeCents: payer.fees.zincFeeCents,
      aiCents,
      runningCents,
      cardFeeBps: payer.fees.cardFeeBps,
      cardFeeFixedCents: payer.fees.cardFeeFixedCents,
    },
  };
}

/**
 * Each idea's price, shipping and tax alone, for a card buyer's screens. Always saved for one:
 * ideaTotalCents refuses an idea without it when the round is read, so a missing one is a bug.
 */
export function cardGoods(ideas: { id: string; goodsCents: number | null }[]): Record<string, number> {
  return Object.fromEntries(
    ideas.map((i) => {
      if (i.goodsCents === null) throw new Error("The idea has no goods total saved.");
      return [i.id, i.goodsCents];
    }),
  );
}

/**
 * Settings > Your phone for a card buyer (Zinc needs one on every order). "bad_phone" unless it's
 * a 10-digit US number. It places nothing: held gifts go on the next tick.
 */
export async function saveCardPhone(d: DbDeps, userId: string, raw: string): Promise<"ok" | "bad_phone" | "not_card"> {
  if ((await readPayer(d, userId)).mode !== "connect") return "not_card";
  const phone = normalizePhone(raw);
  if (!phone) return "bad_phone";
  const { error } = await d.db.schema("concierge").from("accounts").update({ buyer_phone: phone }).eq("user_id", userId);
  if (error) fail("Saving the phone failed", error);
  logEvent("card.phone_saved", { user_id: userId });
  return "ok";
}
