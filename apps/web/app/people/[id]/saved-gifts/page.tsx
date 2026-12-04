import { Suspense } from "react";
import { notFound } from "next/navigation";
import { AppNav } from "@/components/app-shell/app-nav";
import { BackLink, PageFrame, PageTitle } from "@/components/app-shell/page-frame";
import { TopBar } from "@/components/app-shell/top-bar";
import { storeLabel } from "@/lib/store-label";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { todayForRequest } from "@/lib/today";
import { directBuyOpen, getPerson, giftsOnOrder, listSavedGifts } from "@/modules/concierge";
import { storeName } from "@/modules/lists";
import { buyGiftAction, checkGiftAction } from "@/app/_buy/actions";
import { directBuyFor } from "@/app/_buy/direct-gate";
import { BuySheet } from "@/app/_buy/sheet";
import { readGiftLinkAction, removeSavedGiftAction, saveGiftAction } from "../../actions";
import { SavedGifts } from "../saved-gifts";

// A person's Saved gifts screen (ALL-93, moved here in ALL-127), opened from
// its row on their page. Signed-out visitors are sent to sign in by proxy.ts.
export default function SavedGiftsPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <>
      <TopBar>
        <AppNav current="give" />
      </TopBar>
      <PageFrame>
        <Suspense fallback={<p className="text-[15px] text-muted-foreground">Loading…</p>}>
          <Loaded params={params} />
        </Suspense>
      </PageFrame>
    </>
  );
}

async function Loaded({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const person = await getPerson(id, await todayForRequest());
  if (!person) notFound();
  const gifts = await listSavedGifts(person.id);
  // Buy on a saved gift with a link, the direct buy (T111): shown only while direct_buy_enabled is
  // on. The user from the session; nothing is looked up until Buy is tapped.
  const userId = (await (await createClient()).auth.getClaims()).data?.claims?.sub ?? null;
  const deps = { db: createAdminClient(), now: new Date() };
  const buy = await directBuyFor(
    "saved",
    gifts.map((g) => ({ id: g.id, name: g.name, imageUrl: g.imageUrl, productUrl: g.productUrl, productId: g.retailerProductId })),
    person.id,
    userId,
    {
      open: (userId) => directBuyOpen(deps, userId),
      onOrder: (userId, personId, onPage) => giftsOnOrder(deps, userId, personId, onPage),
    },
  );

  const screen = (
    <SavedGifts
      personId={person.id}
      name={person.name}
      gifts={gifts.map((g) => ({ ...g, store: storeLabel(g.productUrl ? storeName(g.productUrl) : null) }))}
      readAction={readGiftLinkAction}
      saveAction={saveGiftAction}
      removeAction={removeSavedGiftAction}
      header={
        <>
          <BackLink href={`/people/${person.id}`} label={person.name} />
          <PageTitle>Saved gifts for {person.name}</PageTitle>
        </>
      }
    />
  );
  if (!buy) return screen;
  return (
    <BuySheet
      personId={person.id}
      personName={person.name}
      gifts={buy.gifts}
      buyable={buy.buyable}
      ordered={buy.ordered}
      checkAction={checkGiftAction}
      buyAction={buyGiftAction}
      entry="saved"
      kind="saved"
      backLabel="Saved gifts"
      returnPath={`/people/${person.id}/saved-gifts`}
    >
      {screen}
    </BuySheet>
  );
}
