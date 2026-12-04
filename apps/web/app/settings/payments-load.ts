import "server-only";
import { headers } from "next/headers";
import type { createClient } from "@/lib/supabase/server";
import type { createAdminClient } from "@/lib/supabase/admin";
import { isTimeZone } from "@/lib/time-zones";
import { cardPayments } from "@/modules/concierge";
import { paymentDate, paymentLine } from "./payment-line";
import type { PaymentRowView } from "./payments-list";

/**
 * The buyer's time zone for payment dates: the one saved in Settings, else the one Vercel guesses
 * from where they are (as Settings' Time zone row does), else UTC.
 */
export async function buyerTimeZone(supabase: Awaited<ReturnType<typeof createClient>>, userId: string): Promise<string> {
  const { data, error } = await supabase.from("profiles").select("timezone").eq("id", userId).maybeSingle();
  if (error) throw new Error(`Reading the time zone failed: ${error.code ?? "unknown"}`);
  if (data?.timezone && isTimeZone(data.timezone)) return data.timezone;
  const guess = (await headers()).get("x-vercel-ip-timezone");
  return guess && isTimeZone(guess) ? guess : "UTC";
}

/** The Payments rows, worded, for the signed-in buyer `userId` (taken from their session). */
export async function paymentRows(
  db: ReturnType<typeof createAdminClient>,
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  now: Date,
): Promise<PaymentRowView[]> {
  const [payments, zone] = await Promise.all([cardPayments(db, userId), buyerTimeZone(supabase, userId)]);
  return payments.map((p) => ({
    id: p.id,
    date: paymentDate(p.placedAt ?? p.createdAt, zone, now),
    title: p.title,
    personName: p.personName,
    ...paymentLine(p),
  }));
}
