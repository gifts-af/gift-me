"use client";

import { Info } from "lucide-react";
import { useSyncExternalStore, type ReactNode } from "react";
import { isRunningInstalled } from "@/lib/install-tip";

const subscribe = () => () => {};

function inHomeScreenApp(): boolean {
  if (typeof window.matchMedia !== "function") return false;
  return isRunningInstalled({
    matchMedia: (query) => window.matchMedia(query),
    navigator: navigator as Navigator & { standalone?: boolean },
  });
}

/**
 * Step 3's sign-in status, unless the page is open in the GiftsAF Home Screen
 * app. The Shortcut opens Safari, which keeps its own sign-in, so the app's
 * session says nothing about where shared gifts will land: then it asks for a
 * Safari sign-in instead. iOS opens our own links inside the app, not Safari,
 * so this is words only. The server draws `children`; the app swaps after mount.
 */
export function SafariSignInNote({ children }: { children: ReactNode }) {
  const installed = useSyncExternalStore(subscribe, inHomeScreenApp, () => false);
  if (!installed) return children;
  return (
    <p className="mt-2.5 flex items-start gap-2 rounded-xl border p-3 text-sm">
      <Info className="mt-0.5 size-[18px] flex-none text-muted-foreground" aria-hidden="true" />
      <span>
        The shortcut opens Safari, which keeps its own sign-in, so sign in to giftsaf.com there too.
      </span>
    </p>
  );
}
