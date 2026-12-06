"use client";

import { useEffect, useState } from "react";
import { installPlatform } from "@/lib/install-tip";

/**
 * The small help line under the add box pointing iPhone and iPad people to the
 * "Save to GiftsAF" Shortcut, which sends a product from any app's Share menu to
 * My list. It reads the browser after mount, so the server render stays empty
 * and other phones and computers never see it. The link itself never wraps.
 */
export function ShortcutLink({ url }: { url: string }) {
  const [onIos, setOnIos] = useState(false);
  useEffect(() => {
    // Browser-only state, read once after mount.
    setOnIos(installPlatform(navigator.userAgent, navigator.maxTouchPoints) === "ios");
  }, []);
  if (!onIos) return null;
  return (
    <p className="-my-2 text-[13px] text-muted-foreground lg:max-w-xl">
      Add gifts from any app&rsquo;s Share button.{" "}
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center whitespace-nowrap text-primary underline underline-offset-[3px]"
      >
        Get the Save to GiftsAF shortcut
      </a>
    </p>
  );
}
