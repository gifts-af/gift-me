"use client";

import { X } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { installPlatform } from "@/lib/install-tip";
import { SHORTCUT_HOW_TO_PATH } from "./shortcut-how-to";

export type Shortcut = {
  /** The Shortcut's iCloud link. The line goes to the how-to page, which opens it. */
  url: string;
  /** The server's reading of the user agent: an iPhone. */
  onIos: boolean;
  /** The page was opened through a share (the Shortcut's ?add=, or the share target's parameters). */
  arrived: boolean;
  /** Signed in: whether the account has the line hidden, and how to remember that. Null for a guest. */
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
    // Private browsing can refuse storage; the line may come back, nothing worse.
  }
}

/**
 * The small help line under the add box pointing iPhone and iPad people to the
 * "Save to GiftsAF" Shortcut, which sends a product from any app's Share menu to
 * My list. It goes for good once the page is opened through a share on an iPhone
 * or iPad (so the Shortcut is installed) or its ✕ is tapped: on the account when
 * signed in, on the device for a guest.
 *
 * Signed in, the server knows all of that, so an iPhone gets the line (or not)
 * in the first render and nothing moves. A guest's answer is on the device, so
 * the line waits for it rather than showing and vanishing. The browser check
 * after mount also adds an iPad that reports itself as a Mac. The link never wraps,
 * and opens the how-to page rather than iCloud, so people learn where the Shortcut
 * shows up once it's added.
 *
 * `otherwise` (the Home Screen tip) shows once the line is known not to show,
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
    <div className="-my-2 flex items-center gap-1 lg:max-w-xl">
      <p className="flex-1 text-[13px] text-muted-foreground">
        Add gifts from any app&rsquo;s Share menu.{" "}
        <Link
          href={SHORTCUT_HOW_TO_PATH}
          className="inline-flex min-h-11 items-center whitespace-nowrap text-primary underline underline-offset-[3px]"
        >
          Install the iPhone shortcut
        </Link>
      </p>
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="shrink-0 text-muted-foreground hover:text-foreground"
        aria-label="Hide the iPhone shortcut tip"
        onClick={hide}
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}
