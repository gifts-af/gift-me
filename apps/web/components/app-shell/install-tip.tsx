"use client";

import { EllipsisVertical, Share, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { APP_NAME } from "@/lib/brand";
import { TipCard } from "./tip-card";
import { type InstallPlatform, installPlatform, isRunningInstalled, isSnoozed } from "@/lib/install-tip";

// "Not now" is remembered per device: installing is per device too.
const DISMISSED_KEY = "giftsaf:install-tip-dismissed-at";

// Chrome's install offer (not yet in TypeScript's DOM types).
type InstallOffer = Event & { prompt: () => Promise<void> };

function readDismissedAt(): string | null {
  try {
    return localStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}

function saveDismissedAt(value: string) {
  try {
    localStorage.setItem(DISMISSED_KEY, value);
  } catch {
    // Storage blocked (private mode): the tip just comes back next visit.
  }
}

/**
 * Invites phone users to add GiftsAF to their Home Screen (ALL-57). Hidden
 * when opened from the Home Screen, on computers, and while snoozed. A page
 * can't tell that the app is installed when it's opened in a browser tab, so
 * "Not now" covers that case. `forSharing` (My list) leads with why on Android,
 * "Add gifts from any app": once installed, GiftsAF is in the Share menu (the
 * manifest's share_target). An iPhone's Share menu needs the Shortcut instead,
 * so its wording stays.
 */
export function InstallTip({ snoozeDays, forSharing = false }: { snoozeDays: number; forSharing?: boolean }) {
  const [platform, setPlatform] = useState<InstallPlatform | null>(null);
  const [offer, setOffer] = useState<InstallOffer | null>(null);

  useEffect(() => {
    const found = installPlatform(navigator.userAgent, navigator.maxTouchPoints);
    const installed = isRunningInstalled({
      matchMedia: (query) => window.matchMedia(query),
      navigator: navigator as Navigator & { standalone?: boolean },
    });
    if (!found || installed || isSnoozed(readDismissedAt(), new Date(), snoozeDays)) return;
    // Reads browser-only state after mount, so the server render stays empty.
    setPlatform(found);

    const onOffer = (event: Event) => {
      event.preventDefault(); // We show our own button instead of Chrome's banner.
      setOffer(event as InstallOffer);
    };
    const onInstalled = () => setPlatform(null);
    window.addEventListener("beforeinstallprompt", onOffer);
    window.addEventListener("appinstalled", onInstalled);

    return () => {
      window.removeEventListener("beforeinstallprompt", onOffer);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [snoozeDays]);

  if (!platform) return null;

  // Chrome's offer works once; if they decline, the menu steps show instead.
  async function install(current: InstallOffer) {
    await current.prompt().catch(() => {});
    setOffer(null);
  }

  function notNow() {
    saveDismissedAt(new Date().toISOString());
    setPlatform(null);
  }

  // On My list, Android leads with what you get: GiftsAF in the Share menu.
  const sharing = forSharing && platform === "android";
  return (
    <TipCard
      icon={<Smartphone aria-hidden="true" />}
      heading={sharing ? "Add gifts from any app" : <>Add {APP_NAME} to your Home Screen</>}
      action={
        platform === "android" &&
        offer && (
          <Button type="button" size="sm" onClick={() => void install(offer)}>
            Install
          </Button>
        )
      }
      onNotNow={notNow}
    >
      {platform === "ios" ? (
        <>
          Tap <Share className="inline size-4 align-text-bottom" aria-label="Share" /> Share, then{" "}
          <strong>Add to Home Screen</strong>.
        </>
      ) : sharing ? (
        offer ? (
          <>Add {APP_NAME} to your Home Screen and it shows up in your Share menu.</>
        ) : (
          <>
            Tap <EllipsisVertical className="inline size-4 align-text-bottom" aria-label="the menu" /> menu, then{" "}
            <strong>Add to Home screen</strong>, and it shows up in your Share menu.
          </>
        )
      ) : offer ? (
        <>Open it like an app, right from your phone.</>
      ) : (
        <>
          Tap <EllipsisVertical className="inline size-4 align-text-bottom" aria-label="the menu" /> menu, then{" "}
          <strong>Add to Home screen</strong>.
        </>
      )}
    </TipCard>
  );
}
