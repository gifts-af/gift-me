import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { AppNav } from "@/components/app-shell/app-nav";
import { BackLink, PageFrame, PageTitle } from "@/components/app-shell/page-frame";
import { TopBar } from "@/components/app-shell/top-bar";
import { readAccess } from "@/components/concierge-gate";
import { createClient } from "@/lib/supabase/server";
import { todayForRequest } from "@/lib/today";
import { getPerson, getProfile, type Db } from "@/modules/concierge";
import { addFactAction, deleteFactAction, editFactAction, setFactActiveAction } from "../../../actions";
import { KindFacts } from "../../what-we-know";
import { AddFact } from "../add-fact";
import { kindLabel, type Kind } from "../kinds";

// One kind's page of What we know (T71), opened from its row there: that kind's facts, each
// opening in place, then a small box that adds to that kind. Turned off lists the turned-off facts
// and has no box. An address that isn't a kind is a 404.
export default function KindPage({ params }: { params: Promise<{ id: string; kind: string }> }) {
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

async function Loaded({ params }: { params: Promise<{ id: string; kind: string }> }) {
  const { id, kind } = await params;
  const label = kindLabel(kind);
  if (!label) notFound();
  const supabase = await createClient();
  const userId = (await supabase.auth.getClaims()).data?.claims?.sub;
  if (!userId) redirect("/");
  const person = await getPerson(id, await todayForRequest());
  if (!person) notFound();
  const [profile, access] = await Promise.all([
    getProfile(supabase as unknown as Db, person.id, person.keepsList),
    readAccess(),
  ]);
  const shown = kind as Kind;

  return (
    <>
      <BackLink href={`/people/${person.id}/know`} label="What we know" />
      <PageTitle>{label}</PageTitle>
      <KindFacts
        personId={person.id}
        kind={shown}
        knowledge={profile}
        editAction={editFactAction}
        setActiveAction={setFactActiveAction}
        deleteAction={deleteFactAction}
      />
      {shown !== "off" && (
        // An unread access (null) hides the "saved for later" line rather than showing it to someone who may have access.
        <AddFact personId={person.id} action={addFactAction} hasAccess={access ? access.access : true} kind={shown} />
      )}
    </>
  );
}
