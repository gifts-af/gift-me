import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { possessive, type Database } from "@gifts-af/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AppNav } from "@/components/app-shell/app-nav";
import { BackLink, PageFrame, PageTitle } from "@/components/app-shell/page-frame";
import { TopBar } from "@/components/app-shell/top-bar";
import { Button } from "@/components/ui/button";
import { APP_NAME } from "@/lib/brand";
import { holdGateFor } from "@/lib/hold-gate";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { roundDbDeps } from "@/lib/wiring";
import { readAddressFix, roundAccess, roundView } from "@/modules/concierge";
import { fixAddressAction } from "../../actions";
import { OtherAccount } from "../../access";
import { AddressFixScreen } from "./address-fix-screen";

// For fixAddressAction on this page: fixing places the gift at Zinc, which can run for a while.
// 300 s is the most Vercel's Fluid compute allows on our plan. Next needs a literal here.
export const maxDuration = 300;

// Fixing an address the store rejected for a gift going to the buyer or another address, from
// the round page's "Fix the address" or the hold email's button. Loading only reads; ordering
// happens in fixAddressAction. No referrer, so stores never see the address.
export const metadata: Metadata = {
  title: APP_NAME,
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

type Params = Promise<{ id: string }>;

export default function AddressFixPage({ params }: { params: Params }) {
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

async function Loaded({ params }: { params: Params }) {
  const { id } = await params;
  const supabase = await createClient();
  const userId = (await supabase.auth.getClaims()).data?.claims?.sub;
  if (!userId) notFound();
  // The only service-role reads: whose round it is, and the fix's own checks, for this user only.
  const deps = roundDbDeps(new Date());
  const access = await roundAccess(id, userId, deps);
  if (access === "missing") notFound();
  if (access === "other") return <OtherAccount />;

  const [view, fix] = await Promise.all([
    roundView(id, supabase as unknown as SupabaseClient<Database>, new Date(), holdGateFor(supabase, userId)),
    readAddressFix({ db: createAdminClient(), now: new Date() }, { userId, roundId: id }),
  ]);
  if (!view) notFound();
  const name = view.round.personName;
  const backTo = name ? `${possessive(name)} gift` : "the gift";
  const back = <BackLink href={`/rounds/${id}`} label={name ? `Gift for ${name}` : "Gift"} />;

  if (fix && fix !== "mixed" && view.hold?.kind === "fix_address") {
    const titles = view.liveOrders
      .filter((o) => fix.orderIds.includes(o.id))
      .map((o) => o.title)
      .join(", ");
    return (
      <>
        {back}
        <PageTitle>Fix the address</PageTitle>
        <AddressFixScreen
          roundId={id}
          titles={titles}
          shipTo={fix.shipTo}
          rejected={fix.rejected}
          capCents={fix.capCents}
          byCard={fix.byCard}
          settingsSame={fix.settingsSame}
          fixAction={fixAddressAction.bind(null, id)}
        />
      </>
    );
  }

  // Nothing to fix here now: say why, and go back to the gift.
  const ordering = view.liveOrders.filter((o) => o.status !== "held");
  const confirmed = ordering.length > 0 && ordering.every((o) => ["placed", "shipped", "delivered"].includes(o.status));
  const titles = ordering.map((o) => o.title).join(", ");
  const says =
    view.closedText ??
    (fix === "mixed"
      ? "These gifts were going to different addresses, so they can't be fixed here. Our email about them has a link to cancel them."
      : view.hold && view.hold.kind !== "fix_address"
        ? view.hold.text
        : ordering.length > 0
          ? confirmed
            ? `Ordered: ${titles}.`
            : `We're ordering it: ${titles}. We'll email you when the store confirms.`
          : "This gift has already been sorted out");
  return (
    <>
      {back}
      <PageTitle>Fix the address</PageTitle>
      <p role="status" className="rounded-xl bg-accent p-3 text-[15px] font-semibold text-accent-foreground">
        {says}
      </p>
      <Button asChild>
        <Link href={`/rounds/${id}`}>{`Back to ${backTo}`}</Link>
      </Button>
    </>
  );
}
