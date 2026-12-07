"use client";

import { Share } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";
import { TipCard } from "@/components/app-shell/tip-card";
import { Button } from "@/components/ui/button";
import { installPlatform } from "@/lib/install-tip";
import { SHORTCUT_HOW_TO_PATH } from "./shortcut-how-to";

export type Shortcut = {
  /** The Shortcut's iCloud link. The tip goes to the how-to page, which opens it. */
  url: string;
  /** The server's reading of the user agent: an iPhone. */
  onIos: boolean;
  /** The page was opened through a share (the Shortcut's ?add=, or the share target's parameters). */
  arrived: boolean;
  /** Signed in: whether the account has the tip hidden, and how to remember that. Null for a guest. */
  account: { hidden: boolean; remember: () => Promise<void> } | null;
};

// A guest's hide is remembered on this device. Kept after signing in, and
// carried to the account then.
const DEVICE_KEY = "giftsaf.iphone-shortcut-hidden";

function hiddenOnDevice(): boolean {
  try {
    return window.localStorage.getItem(DEVICE_KEY) === "1";
  } catch {
    return false;
  }
}

function hideOnDevice(): void {
  try {
    window.localStorage.setItem(DEVICE_KEY, "1");
  } catch {
    // Private browsing can refuse storage; the tip may come back, nothing worse.
  }
}

/**
 * The tip under the add box pointing iPhone and iPad people to the "Save to
 * GiftsAF" Shortcut, which sends a product from any app's Share menu to My list.
 * It's the same card as the Home Screen tip, leading with why. It goes for good
 * once the page is opened through a share on an iPhone or iPad (so the Shortcut
 * is installed) or its Not now is tapped: on the account when signed in, on the
 * device for a guest.
 *
 * Signed in, the server knows all of that, so an iPhone gets the tip (or not)
 * in the first render and nothing moves. A guest's answer is on the device, so
 * the tip waits for it rather than showing and vanishing. The browser check
 * after mount also adds an iPad that reports itself as a Mac. Set it up opens
 * the how-to page rather than iCloud, so people learn where the Shortcut
 * shows up once it's added.
 *
 * `otherwise` (the Home Screen tip) shows once the tip is known not to show,
 * never while that's still being read, so a phone never gets both.
 */
export function ShortcutLink({ onIos, arrived, account, otherwise = null }: Shortcut & { otherwise?: ReactNode }) {
  // null until known: a guest's device answer, or a phone the server couldn't place.
  const [shown, setShown] = useState<boolean | null>(() => {
    if (account?.hidden) return false;
    return account !== null && onIos && !arrived ? true : null;
  });

  function hide() {
    setShown(false);
    if (account) {
      if (!account.hidden) account.remember().catch(() => {});
    } else {
      hideOnDevice();
    }
  }

  useEffect(() => {
    // Browser-only state, read once after mount.
    if (installPlatform(navigator.userAgent, navigator.maxTouchPoints) !== "ios") return setShown(false);
    if (account?.hidden) return setShown(false);
    if (arrived || hiddenOnDevice()) return hide();
    setShown(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount
  }, []);

  if (shown === false) return otherwise;
  if (shown === null) return null;
  return (
    <TipCard
      icon={<Share aria-hidden="true" />}
      heading="Found something in Amazon or Safari?"
      action={
        <Button asChild size="sm">
          <Link href={SHORTCUT_HOW_TO_PATH}>Set it up · 1 minute</Link>
        </Button>
      }
      onNotNow={hide}
    >
      Tap Share → <strong>Save to GiftsAF</strong> and it lands right here on your list.
    </TipCard>
  );
}
