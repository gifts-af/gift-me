import { Suspense } from "react";
import { AppNav } from "@/components/app-shell/app-nav";
import { PageFrame, PageTitle } from "@/components/app-shell/page-frame";
import { TopBar } from "@/components/app-shell/top-bar";
import { giveCardCopy } from "@/components/concierge/add-card-copy";
import { AddCardPrompt, CardSavedLine } from "@/components/concierge/add-card-prompt";
import { readAddCardState } from "@/components/concierge/add-card-slot";
import { ConciergeClosedCard } from "@/components/home/concierge-closed-card";
import { GiftsSection } from "@/components/home/gifts-section";
import { HomeScreenTip } from "@/components/home/home-screen-tip";
import { PeopleSection } from "@/components/home/people-section";
import { YouCard } from "@/components/home/you-card";
import { startCardAction } from "@/app/rounds/actions";
import { CardReturnNotice } from "@/app/rounds/card-ui";
import { getMyListSummary } from "@/modules/lists";

// Give: the people you buy for (T58). You come first, with the
// way to your own list. The card and the people load separately, so a slow or
// failing concierge can't hold up the list (T19). People are free; without the
// concierge, the closed card comes after them. A card buyer without a card sees
// Add a card at the top, and "Card saved" once after saving one. Signed-out
// visitors are sent to sign in by proxy.ts.
export default function GivePage({ searchParams }: { searchParams: Promise<{ card?: string }> }) {
  return (
    <>
      <TopBar>
        <AppNav current="give" />
      </TopBar>
      <PageFrame wide>
        <Suspense fallback={null}>
          <AddCardTop searchParams={searchParams} />
        </Suspense>
        <Suspense fallback={null}>
          <HomeScreenTip />
        </Suspense>
        {/* On its own, so slow or failing gifts never hold up the people. */}
        <Suspense fallback={null}>
          <GiftsSection />
        </Suspense>
        <section aria-labelledby="people-heading" className="flex flex-col gap-3">
          <PageTitle id="people-heading">People</PageTitle>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            <Suspense fallback={<YouCard />}>
              <YourCard />
            </Suspense>
            <Suspense fallback={<p className="col-span-full text-[15px] text-muted-foreground">Loading…</p>}>
              <PeopleSection />
            </Suspense>
          </div>
        </section>
        <Suspense fallback={null}>
          <ConciergeClosedCard />
        </Suspense>
      </PageFrame>
    </>
  );
}

/** Add a card until there's one; back from Stripe, "Card saved" once, or the cancelled line. */
async function AddCardTop({ searchParams }: { searchParams: Promise<{ card?: string }> }) {
  const [{ card: back }, state] = await Promise.all([searchParams, readAddCardState()]);
  if (back === "saved" && state === null) return <CardSavedLine />;
  if (!state) return null;
  return (
    <div className="flex max-w-2xl flex-col gap-2">
      {back === "cancelled" && <CardReturnNotice status={back} />}
      <AddCardPrompt {...giveCardCopy()} start={startCardAction.bind(null, { kind: "give" })} paused={state === "paused"} />
    </div>
  );
}

async function YourCard() {
  const summary = await getMyListSummary();
  return <YouCard count={summary ? summary.count : null} />;
}
