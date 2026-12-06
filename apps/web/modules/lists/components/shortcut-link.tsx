"use client";

import { useEffect, useState } from "react";
import { installPlatform } from "@/lib/install-tip";

/**
 * The small help line under the add box pointing iPhone and iPad people to the
 * "Save to GiftsAF" Shortcut, which sends a product from any app's Share menu to
 * My list. `onIos` is the server's reading of the user agent, so an iPhone gets
 * the line in the first render and the list doesn't move; the browser check after
 * mount adds an iPad that reports itself as a Mac. The link itself never wraps.
 */
export function ShortcutLink({ url, onIos }: { url: string; onIos: boolean }) {
  const [shown, setShown] = useState(onIos);
  useEffect(() => {
    // Browser-only state, read once after mount.
    setShown(installPlatform(navigator.userAgent, navigator.maxTouchPoints) === "ios");
  }, []);
  if (!shown) return null;
  return (
    <p className="-my-2 text-[13px] text-muted-foreground lg:max-w-xl">
      Add gifts from any app&rsquo;s Share menu.{" "}
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center whitespace-nowrap text-primary underline underline-offset-[3px]"
      >
        Install the iPhone shortcut
      </a>
    </p>
  );
}
