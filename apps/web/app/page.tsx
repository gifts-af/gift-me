import type { Metadata } from "next";
import { Suspense } from "react";
import { AppNav } from "@/components/app-shell/app-nav";
import { PageFrame } from "@/components/app-shell/page-frame";
import { TopBar } from "@/components/app-shell/top-bar";
import { SendHome } from "@/components/home/send-home";

// Signed in, / sends you home: My list, or Give if this browser last used it (lib/home-tab.ts).
// proxy.ts shows signed-out visitors the public home page here instead.
// The site root is the home page's one address for search engines.
export const metadata: Metadata = { alternates: { canonical: "/" } };

export default function Home() {
  return (
    <>
      <TopBar>
        <AppNav />
      </TopBar>
      <PageFrame>
        <Suspense fallback={<p className="text-[15px] text-muted-foreground">Loading…</p>}>
          <SendHome />
        </Suspense>
      </PageFrame>
    </>
  );
}
