import { notFound, unstable_rethrow } from "next/navigation";
import { Suspense } from "react";
import { AppNav } from "@/components/app-shell/app-nav";
import { BackLink, PageFrame, PageTitle } from "@/components/app-shell/page-frame";
import { TopBar } from "@/components/app-shell/top-bar";
import { ConciergeGate } from "@/components/concierge-gate";
import { errorFields, logEvent } from "@/lib/log";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { cardBuyer, cardPayment, isId, type CardPayment, type FeeSheet } from "@/modules/concierge";
import { paymentDate } from "../../payment-line";
import { buyerTimeZone } from "../../payments-load";
import { ReceiptView } from "../../receipt-view";

type Params = Promise<{ orderId: string }>;

/** A card order's receipt, from Settings > Paying for gifts > Payments. Only the buyer's own. */
export default function ReceiptPage({ params }: { params: Params }) {
  return (
    <>
      <TopBar>
        <AppNav current="give" />
      </TopBar>
      <PageFrame>
        <Suspense fallback={<p className="text-[15px] text-muted-foreground">Loading…</p>}>
          <ConciergeGate>
            <BackLink href="/settings/paying" label="Paying for gifts" />
            <Suspense fallback={<p className="text-[15px] text-muted-foreground">Loading your receipt…</p>}>
              <Loaded params={params} />
            </Suspense>
          </ConciergeGate>
        </Suspense>
      </PageFrame>
    </>
  );
}

/**
 * Today's fee words and parts for the (i) breakdown; null for a buyer who no longer pays by card
 * or when they can't be read, so the receipt's own figures still show.
 */
async function feeWords(db: ReturnType<typeof createAdminClient>, now: Date, userId: string): Promise<FeeSheet | null> {
  try {
    const buyer = await cardBuyer({ db, now }, userId);
    return buyer.mode === "connect" ? buyer.fee : null;
  } catch (error) {
    unstable_rethrow(error);
    logEvent("card.receipt_fee_load_failed", { user_id: userId, ...errorFields(error) });
    return null;
  }
}

async function Loaded({ params }: { params: Params }) {
  const { orderId } = await params;
  let userId: string | undefined;
  let loaded: { payment: CardPayment; date: string; fee: FeeSheet | null } | null;
  try {
    const supabase = await createClient();
    userId = (await supabase.auth.getClaims()).data?.claims?.sub;
    if (!userId) notFound();
    const db = createAdminClient();
    const now = new Date();
    const [payment, zone, fee] = await Promise.all([cardPayment(db, userId, orderId), buyerTimeZone(supabase, userId), feeWords(db, now, userId)]);
    loaded = payment ? { payment, date: paymentDate(payment.placedAt ?? payment.createdAt, zone, now), fee } : null;
  } catch (error) {
    unstable_rethrow(error);
    logEvent("card.receipt_load_failed", { user_id: userId ?? null, order_id: isId(orderId) ? orderId : null, ...errorFields(error) });
    return (
      <>
        <PageTitle>Receipt</PageTitle>
        <p role="status" className="text-[15px]">
          We couldn&apos;t load this receipt. Reload the page to try again.
        </p>
      </>
    );
  }
  if (!loaded) notFound();
  return (
    <>
      <PageTitle>{loaded.payment.title}</PageTitle>
      <ReceiptView {...loaded} />
    </>
  );
}
