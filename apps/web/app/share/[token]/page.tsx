import { possessive } from "@gifts-af/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { AppNav } from "@/components/app-shell/app-nav";
import { sharedListTab } from "@/components/app-shell/product-tabs";
import { PageFrame } from "@/components/app-shell/page-frame";
import { TopBar } from "@/components/app-shell/top-bar";
import { APP_NAME } from "@/lib/brand";
import { shareSeason } from "@/lib/share-season";
import { createAdminClient } from "@/lib/supabase/admin";
import { todayForRequest } from "@/lib/today";
import { createClient } from "@/lib/supabase/server";
import { getPerson, listBuyOpen, listPeople, orderedListItems } from "@/modules/concierge";
import { SharedList, getSharedList, getSharePreview, type SharedListData } from "@/modules/lists";
import { buyGiftAction, checkGiftAction } from "@/app/_buy/actions";
import { BuySheet } from "@/app/_buy/sheet";
import { addFromShareAction, linkFromShareAction, unlinkFromShareAction } from "./actions";
import { listBuyFor } from "./list-buy-gate";
import { ListCard } from "./list-card";

// For Buy now on this page: it places the gift at Zinc, which can run for a while (one
// zinc_place_budget_ms plus a request in flight), as the round's buy page allows. Next needs a literal.
export const maxDuration = 300;

// A share link is private to whoever has it: keep it out of search (ALL-123).
const ROBOTS = { index: false, follow: false } as const;

// The chat preview names the owner and nothing else (ALL-123). Unknown or
// reset link, no name, or the setting off: the generic title (the image does
// the same). Read per request, so a reset link stops showing the name.
export async function generateMetadata({ params }: PageProps<"/share/[token]">): Promise<Metadata> {
  await connection();
  const { token } = await params;
  const preview = await getSharePreview(token);
  if (!preview?.ownerName) return { title: APP_NAME, robots: ROBOTS };
  const title = `${possessive(preview.ownerName)} wish list on ${APP_NAME}`;
  return { title, openGraph: { title, siteName: APP_NAME, type: "website" }, twitter: { title }, robots: ROBOTS };
}

// The card above the list (ALL-123): nothing for the owner or when the
// setting is off (AC-25, E7). Otherwise sign in, add or link, or remove.
async function Card({ list, token, season }: { list: SharedListData; token: string; season: string | null }) {
  if (list.isOwner || !list.cardEnabled) return null;
  const actions = { linkAction: linkFromShareAction, unlinkAction: unlinkFromShareAction };
  const base = { token, displayName: list.ownerName, season, ...actions };
  if (!list.viewer.signedIn) return <ListCard state="signed-out" candidates={[]} linked={null} {...base} />;

  const today = await todayForRequest();
  if (list.linkedPerson) {
    const person = await getPerson(list.linkedPerson.id, today);
    const linked = { ...list.linkedPerson, sharedAddress: person?.address.kind === "shared" };
    return <ListCard state="linked" candidates={[]} linked={linked} {...base} />;
  }
  // Only people with no list linked: the picker never replaces a link (AC-20).
  const candidates = (await listPeople(today)).filter((p) => !p.keepsList).map(({ id, name }) => ({ id, name }));
  return <ListCard state="add" candidates={candidates} linked={null} {...base} />;
}

// Params and the session cookie are runtime data, so the loader has to
// render inside <Suspense> under cacheComponents. Works signed out.
async function SharedListLoader({ params }: PageProps<"/share/[token]">) {
  const { token } = await params;
  const list = await getSharedList(token);
  if (!list) notFound();
  // Only signed-out visitors see the season's wording; everyone else's page is unchanged.
  const season = list.viewer.signedIn || list.isOwner ? null : await shareSeason(createAdminClient(), await todayForRequest());
  // Buy (T104, T111): only for a card buyer, on a list linked to one of their people or one they
  // could add; nothing is looked up until Buy is tapped. The user comes from the session (list-buy-gate.ts).
  const userId = list.viewer.signedIn && !list.isOwner ? await sessionUserId() : null;
  const deps = { db: createAdminClient(), now: new Date() };
  const gate = await listBuyFor(list, userId, {
    open: (id) => listBuyOpen(deps, id),
    ordered: (id, itemIds) => orderedListItems(deps, id, itemIds),
  });
  const tab = sharedListTab({ signedIn: list.viewer.signedIn, isOwner: list.isOwner });
  // The owner sees their list without claims (product decision 39): the
  // database leaves them out, so there's nothing to spoil and no gate.
  const shared = (
    <SharedList
      list={list}
      token={token}
      nav={list.viewer.signedIn ? <AppNav current={tab} /> : undefined}
      top={<Card list={list} token={token} season={season} />}
      addToMine={addFromShareAction}
      season={season}
      ordered={gate.ordered}
    />
  );
  if (!gate.buy) return shared;
  // Not linked to one of the buyer's people yet: Buy says to add them, with the same add or link
  // card as above the list, and looks nothing up (T111 B).
  const name = list.linkedPerson?.name ?? list.ownerName;
  const explain = gate.buy.personId
    ? undefined
    : { text: `Add ${name ?? "them"} to your people to buy this.`, body: <Card list={list} token={token} season={season} /> };
  return (
    <BuySheet
      // Linking from the explain view remounts the sheet, so the list comes back with Buy that buys.
      key={gate.buy.personId ?? "unlinked"}
      personId={gate.buy.personId}
      personName={name ?? "them"}
      gifts={list.items}
      buyable={gate.buy.ids}
      ordered={gate.ordered}
      checkAction={checkGiftAction}
      buyAction={buyGiftAction}
      entry="share"
      backLabel={name ? `${possessive(name)} list` : "Their list"}
      returnPath={`/share/${token}`}
      {...(explain ? { explain } : {})}
      claimHere
    >
      {shared}
    </BuySheet>
  );
}

async function sessionUserId(): Promise<string | null> {
  return (await (await createClient()).auth.getClaims()).data?.claims?.sub ?? null;
}

export default function SharePage(props: PageProps<"/share/[token]">) {
  return (
    <Suspense
      fallback={
        <>
          <TopBar />
          <PageFrame wide>
            <p className="text-[15px] text-muted-foreground" aria-busy="true">
              Loading…
            </p>
          </PageFrame>
        </>
      }
    >
      <SharedListLoader {...props} />
    </Suspense>
  );
}
