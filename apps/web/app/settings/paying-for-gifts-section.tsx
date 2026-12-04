import { unstable_rethrow } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { errorFields, logEvent } from "@/lib/log";
import { cardBuyer, cardVisitAllowed, getPaymentStatus, hasPaidFeatures, hasZincConnection, savedCard, waitingCardGifts } from "@/modules/concierge";
import { siteUrl } from "@/lib/site-url";
import { startCardAction } from "@/app/rounds/actions";
import { cancelZincConnect, disconnectZincAccount, pollZincConnect, removeCardAction, saveBuyerPhone, saveCardPhoneAction, startZincConnect } from "./actions";
import { CardPaying, type CardPayingInitial, type SavedCardView } from "./card-paying";
import { PayingForGifts, type PayingInitial } from "./paying-for-gifts";
import { PaymentsList, type PaymentRowView } from "./payments-list";
import { paymentRows } from "./payments-load";
import { stripeWiring, zincWiring } from "@/lib/wiring";

const actions = {
  start: startZincConnect,
  poll: pollZincConnect,
  cancel: cancelZincConnect,
  disconnect: disconnectZincAccount,
  savePhone: saveBuyerPhone,
};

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

// Loads what Settings > Paying for gifts shows (ALL-32). A card buyer (a new account with no
// account row is one) sees their card instead of Zinc (ALL-98 mock-ups 4a to 4c) whenever they
// could add one; a wallet buyer sees today's screen. Someone without paid features
// never reaches Zinc; a paid user where Zinc isn't switched on sees a plain line, and a
// failed load shows a short line instead of taking Settings down with it. Anyone with a
// Zinc key still saved can always disconnect it (owner, S7).
export async function PayingForGiftsSection({ cardReturn = null }: { cardReturn?: string | null } = {}) {
  let userId: string | undefined;
  let initial: PayingInitial;
  let card: CardPayingInitial | null = null;
  let rows: PaymentRowView[] | null = null;
  let walletUrl = "";
  try {
    const supabase = await createClient();
    const { data: auth } = await supabase.auth.getClaims();
    userId = auth?.claims?.sub;
    if (!userId) return null;
    const db = createAdminClient();
    const buyer = await cardBuyer({ db, now: new Date() }, userId);
    // The card screens show whenever a card could be added (the rule startCardSession uses),
    // not only once paid: adding the card is what turns paid features on.
    const cardScreens = buyer.mode === "connect" && (await cardVisitAllowed({ db, now: new Date() }, userId));
    const paid = await hasPaidFeatures(db, userId);
    const wiring = paid && buyer.mode !== "connect" ? await zincWiring(db) : null;
    if (buyer.mode === "connect" && cardScreens) {
      const [saved, waitingGifts, history] = await Promise.all([
        buyer.hasCard ? liveCard(db, userId) : null,
        waitingCardGifts(db, userId),
        payments(db, supabase, userId, new Date()),
      ]);
      rows = history;
      card = { on: buyer.on, card: saved, phone: buyer.phone, cardReturn, waitingGifts };
      initial = { kind: "not_allowed" };
    } else if (!paid || !wiring) {
      const text = paid ? "Paying for gifts isn't switched on here yet." : null;
      if (await hasZincConnection(userId, db)) {
        initial = { kind: "message", text: text ?? "Buying gifts is paused for your account.", canDisconnect: true };
      } else {
        initial = text ? { kind: "message", text } : { kind: "not_allowed" };
      }
    } else {
      walletUrl = wiring.walletUrl;
      initial = await getPaymentStatus(userId, wiring.deps);
    }
    // Someone who paid by card before (since moved to the wallet, or the card screens are off)
    // still sees those payments, but no empty list.
    if (!card) {
      const past = await payments(db, supabase, userId, new Date());
      rows = past && past.length > 0 ? past : null;
    }
  } catch (error) {
    unstable_rethrow(error); // Next's end-of-prerender signal isn't a failure (ALL-87).
    logEvent("zinc.settings_load_failed", { user_id: userId ?? null, ...errorFields(error) });
    initial = { kind: "message", text: "We couldn't load your payment settings. Reload the page to try again." };
  }
  if (card) {
    return (
      <div className="flex flex-col gap-8">
        <CardPaying initial={card} actions={cardActions} />
        <PaymentsList rows={rows} />
      </div>
    );
  }
  const wallet = <PayingForGifts initial={initial} actions={actions} walletUrl={walletUrl} />;
  if (!rows) return wallet;
  return (
    <div className="flex flex-col gap-8">
      {wallet}
      <PaymentsList rows={rows} />
    </div>
  );
}
