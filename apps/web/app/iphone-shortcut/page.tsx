import type { Metadata } from "next";
import Link from "next/link";
import { notFound, unstable_rethrow } from "next/navigation";
import { Suspense } from "react";
import { AppNav } from "@/components/app-shell/app-nav";
import { TopBar } from "@/components/app-shell/top-bar";
import { ThemeToggle } from "@/components/theme-toggle";
import { APP_NAME } from "@/lib/brand";
import { iphoneShortcutUrl } from "@/lib/iphone-shortcut";
import { errorFields, logEvent } from "@/lib/log";
import { withNext } from "@/lib/safe-next";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { SHORTCUT_HOW_TO_PATH, ShortcutHowTo } from "@/modules/lists";

export const metadata: Metadata = {
  title: `Save gifts from any app · ${APP_NAME}`,
  description: "Get the Save to GiftsAF iPhone shortcut and add a gift from any app's Share menu.",
};

async function signedIn(): Promise<boolean> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return !!data?.claims?.sub;
}

async function BarEnd() {
  if (await signedIn()) return <AppNav current="get" />;
  return (
    <div className="ml-auto flex items-center gap-3 text-[14px] font-semibold">
      <Link href={withNext("/auth/login", SHORTCUT_HOW_TO_PATH)} className="inline-flex min-h-11 items-center text-primary">
        Sign in
      </Link>
      <ThemeToggle />
    </div>
  );
}

// The page exists only while the setting holds an iCloud Shortcut link; with
// none (or an unreadable one) there's nothing to install, so it's not found.
async function HowTo() {
  // The cookie read comes first: the admin client can't be made while the page prerenders.
  const isSignedIn = await signedIn();
  let url: string | null = null;
  try {
    url = await iphoneShortcutUrl(createAdminClient());
  } catch (error) {
    unstable_rethrow(error);
    logEvent("iphone_shortcut.unreadable", errorFields(error));
  }
  if (!url) notFound();
  return <ShortcutHowTo url={url} signedIn={isSignedIn} />;
}

export default function IphoneShortcutPage() {
  return (
    <>
      <TopBar>
        <Suspense fallback={null}>
          <BarEnd />
        </Suspense>
      </TopBar>
      <Suspense fallback={null}>
        <HowTo />
      </Suspense>
    </>
  );
}
