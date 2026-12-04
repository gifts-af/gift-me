// Settings > Paying for gifts > Payments: the buyer's card orders and what each was charged. Read
// only, from concierge.orders: nothing new is stored. The service role reads it, since the charge
// columns aren't granted to signed-in users (T56), so every read is filtered to the buyer's own
// user id, taken from their session by the caller, never from the page.
import type { FeeInputs } from "@gifts-af/core";
import { isId } from "../profile/rules";
import { fail } from "../purchase/store";
import type { DbDeps } from "../zinc/types";

export type CardPayment = {
  id: string;
  roundId: string;
  title: string;
  /** Who it's for; null when the person was since removed. */
  personName: string | null;
  status: string;
  failureType: string | null;
  failureCode: string | null;
  createdAt: string;
  placedAt: string | null;
  deliveredAt: string | null;
  /** Price, shipping and tax as the store charged them, once placed. */
  subtotalCents: number | null;
  shippingCents: number | null;
  taxCents: number | null;
  goodsCents: number | null;
  /** What the card was charged (final_charge_cents); null when nothing was. */
  chargedCents: number | null;
  /** The most the card could be charged, as shown at approval. */
  maxChargeCents: number | null;
  refundCents: number | null;
  /** The fee inputs the order was approved with. */
  fees: FeeInputs | null;
  /** The AI and hosting parts of fees.marginCents as charged; null when they aren't known. */
  feeParts: { aiCents: number; runningCents: number } | null;
};

const COLUMNS =
  "id, round_id, status, failure_type, failure_code, created_at, placed_at, delivered_at, subtotal_cents, shipping_cents, tax_cents, total_cents, " +
  "final_charge_cents, max_charge_cents, refund_cents, margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents, fee_part_ai_cents, fee_part_running_cents, gift_ideas(title), gift_rounds(person_id)";

type Row = {
  id: string;
  round_id: string;
  status: string;
  failure_type: string | null;
  failure_code: string | null;
  created_at: string;
  placed_at: string | null;
  delivered_at: string | null;
  subtotal_cents: number | null;
  shipping_cents: number | null;
  tax_cents: number | null;
  total_cents: number | null;
  final_charge_cents: number | null;
  max_charge_cents: number | null;
  refund_cents: number | null;
  margin_cents: number | null;
  zinc_fee_cents: number | null;
  card_fee_bps: number | null;
  card_fee_fixed_cents: number | null;
  fee_part_ai_cents: number | null;
  fee_part_running_cents: number | null;
  gift_ideas: { title: string } | null;
  gift_rounds: { person_id: string } | null;
};

async function read(db: DbDeps["db"], userId: string, orderId?: string): Promise<CardPayment[]> {
  let q = db.schema("concierge").from("orders").select(COLUMNS).eq("user_id", userId).eq("funding_mode", "connect");
  if (orderId) q = q.eq("id", orderId);
  const { data, error } = await q.order("created_at", { ascending: false }).order("id");
  if (error) fail("Reading the card payments failed", error);
  const rows = (data ?? []) as unknown as Row[];
  const personIds = [...new Set(rows.flatMap((r) => (r.gift_rounds ? [r.gift_rounds.person_id] : [])))];
  const names = new Map<string, string>();
  if (personIds.length) {
    const people = await db.from("people").select("id, name").eq("user_id", userId).in("id", personIds);
    if (people.error) fail("Reading the payments' people failed", people.error);
    for (const p of people.data ?? []) names.set(p.id, p.name);
  }
  return rows.map((r) => ({
    id: r.id,
    roundId: r.round_id,
    title: r.gift_ideas?.title ?? "Gift",
    personName: (r.gift_rounds && names.get(r.gift_rounds.person_id)) ?? null,
    status: r.status,
    failureType: r.failure_type,
    failureCode: r.failure_code,
    createdAt: r.created_at,
    placedAt: r.placed_at,
    deliveredAt: r.delivered_at,
    subtotalCents: r.subtotal_cents,
    shippingCents: r.shipping_cents,
    taxCents: r.tax_cents,
    goodsCents: r.total_cents,
    chargedCents: r.final_charge_cents,
    maxChargeCents: r.max_charge_cents,
    refundCents: r.refund_cents,
    fees:
      r.margin_cents === null || r.zinc_fee_cents === null || r.card_fee_bps === null || r.card_fee_fixed_cents === null
        ? null
        : { marginCents: r.margin_cents, zincFeeCents: r.zinc_fee_cents, cardFeeBps: r.card_fee_bps, cardFeeFixedCents: r.card_fee_fixed_cents },
    feeParts:
      r.fee_part_ai_cents === null || r.fee_part_running_cents === null ? null : { aiCents: r.fee_part_ai_cents, runningCents: r.fee_part_running_cents },
  }));
}

/** The buyer's card orders, newest first. */
export function cardPayments(db: DbDeps["db"], userId: string): Promise<CardPayment[]> {
  return read(db, userId);
}

/** One of the buyer's card orders, for its receipt; null when it isn't theirs or isn't a card order. */
export async function cardPayment(db: DbDeps["db"], userId: string, orderId: string): Promise<CardPayment | null> {
  if (!isId(orderId)) return null;
  return (await read(db, userId, orderId))[0] ?? null;
}
