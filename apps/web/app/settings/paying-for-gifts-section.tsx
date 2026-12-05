import { unstable_rethrow } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { errorFields, logEvent } from "@/lib/log";
import { cardBuyer, cardVisitAllowed, savedCard, waitingCardGifts } from "@/modules/concierge";
import { siteUrl } from "@/lib/site-url";
import { startCardAction } from "@/app/rounds/actions";
import { removeCardAction, saveCardPhoneAction } from "./actions";
import { CardPaying, type CardPayingInitial, type SavedCardView } from "./card-paying";
import { PaymentsList, type PaymentRowView } from "./payments-list";
import { paymentRows } from "./payments-load";
import { stripeWiring } from "@/lib/wiring";

const cardActions = {
  startCard: startCardAction.bind(null, "settings"),
  remove: removeCardAction,
  savePhone: saveCardPhoneAction,
};

/** The saved card's brand and last four, read live from Stripe; "unreadable" when Stripe can't be asked. */
async function liveCard(db: ReturnType<typeof createAdminClient>, userId: string): Promise<SavedCardView> {
  try {
    const stripe = await stripeWiring(db);
    if (!stripe) return "unreadable";
    return (await savedCard({ db, now: new Date(), stripe, siteUrl: siteUrl() }, userId)) ?? "unreadable";
  } catch (error) {
    unstable_rethrow(error);
    // Stripe's error code only (E6).
    logEvent("card.read_failed", { user_id: userId, ...errorFields(error) });
    return "unreadable";
  }
}

/** The Payments rows; null when they couldn't be read, so the card above still shows. */
async function payments(...args: Parameters<typeof paymentRows>): Promise<PaymentRowView[] | null> {
  try {
    return await paymentRows(...args);
  } catch (error) {
    unstable_rethrow(error);
    logEvent("card.payments_load_failed", { user_id: args[2], ...errorFields(error) });
    return null;
  }
}

function Line({ text }: { text: string }) {
  return (
    <p role="status" className="text-[15px] text-muted-foreground [text-wrap:balance]">
      {text}
    </p>
  );
}

// Loads what Settings > Paying for gifts shows: every buyer pays by card (planning 72), so it's
// their card (ALL-98 mock-ups 4a to 4c) whenever they could add one (the rule startCardSession
// uses: adding the card is what turns paid features on), then their payments. Otherwise a plain
// line, with any past payments under it; a failed load shows a short line instead of taking
// Settings down with it.
export async function PayingForGiftsSection({ cardReturn = null }: { cardReturn?: string | null } = {}) {
  let userId: string | undefined;
  try {
    const supabase = await createClient();
    const { data: auth } = await supabase.auth.getClaims();
    userId = auth?.claims?.sub;
    if (!userId) return null;
    const db = createAdminClient();
    if (await cardVisitAllowed({ db, now: new Date() }, userId)) {
      const buyer = await cardBuyer({ db, now: new Date() }, userId);
      const [saved, waitingGifts, rows] = await Promise.all([
        buyer.hasCard ? liveCard(db, userId) : null,
        waitingCardGifts(db, userId),
        payments(db, supabase, userId, new Date()),
      ]);
      const card: CardPayingInitial = { on: buyer.on, card: saved, phone: buyer.phone, cardReturn, waitingGifts };
      return (
        <div className="flex flex-col gap-8">
          <CardPaying initial={card} actions={cardActions} />
          <PaymentsList rows={rows} />
        </div>
      );
    }
    // Someone who paid before still sees those payments, but no empty list.
    const past = await payments(db, supabase, userId, new Date());
    const line = <Line text="Buying gifts isn't open on your account yet. We'll tell you when it opens up." />;
    if (!past || past.length === 0) return line;
    return (
      <div className="flex flex-col gap-8">
        {line}
        <PaymentsList rows={past} />
      </div>
    );
  } catch (error) {
    unstable_rethrow(error); // Next's end-of-prerender signal isn't a failure (ALL-87).
    logEvent("card.settings_load_failed", { user_id: userId ?? null, ...errorFields(error) });
    return <Line text="We couldn't load your payment settings. Reload the page to try again." />;
  }
}
