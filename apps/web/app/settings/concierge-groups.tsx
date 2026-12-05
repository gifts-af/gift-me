import { unstable_rethrow } from "next/navigation";
import { AccessCheckFailed, readAccess } from "@/components/concierge-gate";
import { SettingsRow } from "@/components/settings-row";
import { errorFields, logEvent } from "@/lib/log";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { cardBuyer, cardVisitAllowed, getConciergeSettings, hasPaidFeatures } from "@/modules/concierge";
import { Group } from "./group";
import { cardRowText, paymentRowText, type CardSummary } from "./rows";

// The card row, from the database alone (no Stripe call here). A failed load shows "Couldn't
// load" and leaves the rest of Settings alone.
async function loadPaymentSummary(): Promise<CardSummary | "not_allowed" | "error"> {
  let userId: string | null = null;
  try {
    const { data: auth, error } = await (await createClient()).auth.getClaims();
    if (error) throw error;
    userId = auth?.claims?.sub ?? null;
    if (!userId) return "error";
    const db = createAdminClient();
    // Only when they could add a card: the same rule startCardSession uses, so a row never
    // offers an Add a card that would be refused.
    if (!(await cardVisitAllowed({ db, now: new Date() }, userId))) return "not_allowed";
    const buyer = await cardBuyer({ db, now: new Date() }, userId);
    if (!buyer.on) return { card: "paused" };
    if (buyer.hasCard) return { card: "saved" };
    // Only an account without paid features is waiting on a card for ideas and reminders; one
    // with the admin flag already has them.
    return { card: "none", ideasWaiting: !(await hasPaidFeatures(db, userId)) };
  } catch (error) {
    unstable_rethrow(error); // Next's end-of-prerender signal isn't a failure.
    logEvent("settings.payment_summary_failed", { user_id: userId, ...errorFields(error) });
    return "error";
  }
}

/** The card row's value: "No card · Add a card" reads as a link (the row opens Paying for gifts). */
function CardRowValue({ s }: { s: CardSummary }) {
  if (s.card !== "none") return cardRowText(s);
  return (
    <>
      No card · <span className="font-semibold text-primary">Add a card</span>
    </>
  );
}

/** The concierge's part of Settings: only with access, and nothing is loaded without it. */
export async function ConciergeGroups() {
  const state = await readAccess();
  if (!state) return <AccessCheckFailed />;
  if (!state.access) return null;
  const [concierge, payment] = await Promise.all([getConciergeSettings(), loadPaymentSummary()]);
  const card = typeof payment === "object" ? payment : null;
  return (
    <>
      <Group title="Reminders">
        <SettingsRow href="/settings/reminders" label="Email" value="By email" />
      </Group>
      <Group title="Gift ideas">
        <SettingsRow href="/settings/over-budget" label="Over-budget allowance" value={`${concierge.overBudgetPct}%`} />
      </Group>
      <div className="flex flex-col gap-1.5">
        <Group title="Paying for gifts">
          <SettingsRow href="/settings/paying" label="Card" value={card ? <CardRowValue s={card} /> : paymentRowText(payment as "not_allowed" | "error")} />
        </Group>
        {card?.card === "none" && card.ideasWaiting && <p className="text-[13px] text-muted-foreground">Gift ideas and reminders start once you add a card.</p>}
      </div>
    </>
  );
}
