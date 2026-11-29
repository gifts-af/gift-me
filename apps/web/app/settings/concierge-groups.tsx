import { unstable_rethrow } from "next/navigation";
import { AccessCheckFailed, readAccess } from "@/components/concierge-gate";
import { SettingsRow } from "@/components/settings-row";
import { errorFields, logEvent } from "@/lib/log";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { zincWiring } from "@/lib/wiring";
import { cardBuyer, cardVisitAllowed, getConciergeSettings, getPaymentSummary, hasPaidFeatures, type PaymentSummary } from "@/modules/concierge";
import { Group } from "./group";
import { cardRowText, paymentRowText, type CardSummary } from "./rows";

// The Zinc row is one word from the database. A failed load shows "Couldn't load" and leaves
// the rest of Settings alone.
async function loadPaymentSummary(): Promise<PaymentSummary | CardSummary | "error"> {
  let userId: string | null = null;
  try {
    const { data: auth, error } = await (await createClient()).auth.getClaims();
    if (error) throw error;
    userId = auth?.claims?.sub ?? null;
    if (!userId) return "error";
    const db = createAdminClient();
    // A card buyer's row is about their card, from the database alone (no Stripe call here),
    // whenever they could add one: the same rule startCardSession uses, so a row never offers an
    // Add a card that would be refused.
    const buyer = await cardBuyer({ db, now: new Date() }, userId);
    if (buyer.mode === "connect" && (await cardVisitAllowed({ db, now: new Date() }, userId))) {
      if (!buyer.on) return { card: "paused" };
      if (buyer.hasCard) return { card: "saved" };
      // Only an account without paid features is waiting on a card for ideas and reminders; one
      // with the admin flag already has them.
      return { card: "none", ideasWaiting: !(await hasPaidFeatures(db, userId)) };
    }
    const zincOn = (await zincWiring(db)) !== null;
    return await getPaymentSummary(userId, db, zincOn, new Date());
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
          {card ? (
            <SettingsRow href="/settings/paying" label="Card" value={<CardRowValue s={card} />} />
          ) : (
            <SettingsRow href="/settings/paying" label="Zinc" value={paymentRowText(payment as PaymentSummary | "error")} />
          )}
        </Group>
        {card?.card === "none" && card.ideasWaiting && <p className="text-[13px] text-muted-foreground">Gift ideas and reminders start once you add a card.</p>}
      </div>
    </>
  );
}
