import { Suspense } from "react";
import { notFound } from "next/navigation";
import { AppNav } from "@/components/app-shell/app-nav";
import { BackLink, PageFrame, PageTitle } from "@/components/app-shell/page-frame";
import { TopBar } from "@/components/app-shell/top-bar";
import { ConciergeGate } from "@/components/concierge-gate";
import { ideasCardCopy } from "@/components/concierge/add-card-copy";
import { AddCardPrompt } from "@/components/concierge/add-card-prompt";
import { readAddCardState } from "@/components/concierge/add-card-slot";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { todayForRequest } from "@/lib/today";
import { appSettingInt } from "@/lib/app-settings";
import { directBuyOpen, getPerson, giftsOnOrder, ideaRunOffer, listBuyOpen, onDemandIdeas, onDemandRun, orderedListItems, personList, savedProductIds, type Db } from "@/modules/concierge";
import { buyGiftAction, checkGiftAction } from "@/app/_buy/actions";
import { BuySheet } from "@/app/_buy/sheet";
import { startCardAction } from "@/app/rounds/actions";
import { saveIdeaAction, suggestIdeasAction } from "../../actions";
import { ideasBuyFor } from "./buy-gate";
import { IdeasScreen } from "./ideas-screen";

// A person's Gift ideas screen (ALL-27), opened from its row on their page. A run can
// take up to two AI and two Zinc timeouts, so the page's actions get 300 s: the run goes on
// after Suggest's response (after()), and this limit covers it there too.
// Signed-out visitors are sent to sign in by proxy.ts.
export const maxDuration = 300;

export default function IdeasPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <>
      <TopBar>
        <AppNav current="give" />
      </TopBar>
      <PageFrame>
        <Suspense fallback={<p className="text-[15px] text-muted-foreground">Loading…</p>}>
          <ConciergeGate back={<Back params={params} />}>
            <Loaded params={params} />
          </ConciergeGate>
        </Suspense>
      </PageFrame>
    </>
  );
}

// Without access nothing is read, so there's no name to go back to.
async function Back({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <BackLink href={`/people/${encodeURIComponent(id)}`} label="Back" />;
}

async function Loaded({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const today = await todayForRequest();
  const person = await getPerson(id, today);
  if (!person) notFound();
  const userDb = await createClient();
  const db = userDb as unknown as Db;
  const [ideas, offer, saved, run, pollMs] = await Promise.all([
    onDemandIdeas(db, person.id, today),
    ideaRunOffer(db),
    savedProductIds(person.id),
    onDemandRun(db, person.id),
    appSettingInt("idea_run_poll_ms", userDb),
  ]);
  // Without paid features, a card buyer who could add a card is asked to, in place of the "not on your account" line.
  const addCard = offer.kind === "not_paid" ? await readAddCardState() : null;
  // Buy on list gifts and AI ideas (T104, T111): the user from the session; nothing is looked up until Buy is tapped.
  const userId = (await userDb.auth.getClaims()).data?.claims?.sub ?? null;
  const deps = { db: createAdminClient(), now: new Date() };
  const buy = await ideasBuyFor(ideas, person.id, userId, {
    open: (id) => listBuyOpen(deps, id),
    ordered: (id, itemIds) => orderedListItems(deps, id, itemIds),
    list: (personId) => personList(userDb, personId),
    // AI ideas, the direct buy: shown only while direct_buy_enabled is on (T111).
    direct: {
      open: (id) => directBuyOpen(deps, id),
      onOrder: (id, personId, gifts) => giftsOnOrder(deps, id, personId, gifts),
    },
  });

  const screen = (
    <IdeasScreen
      personId={person.id}
      personName={person.name}
      offer={offer}
      ideas={ideas}
      action={suggestIdeasAction}
      run={run}
      pollMs={pollMs}
      savedProductIds={saved}
      saveAction={saveIdeaAction}
      addCard={addCard ? <AddCardPrompt {...ideasCardCopy()} start={startCardAction.bind(null, { kind: "ideas", personId: person.id })} paused={addCard === "paused"} /> : undefined}
      header={
        <>
          <BackLink href={`/people/${person.id}`} label={person.name} />
          <PageTitle>Gift ideas for {person.name}</PageTitle>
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
      entry="ideas"
      backLabel="Gift ideas"
      returnPath={`/people/${person.id}/ideas`}
    >
      {screen}
    </BuySheet>
  );
}
