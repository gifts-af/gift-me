"use client";

import { useState } from "react";
import { GiftTag, isBlankPhoto } from "@/components/gift-tag";
import { cn } from "@/lib/utils";

// A gift idea's product photo (ALL-29 AC-17), or the GiftsAF tag when there isn't one or it
// won't load. Photos come only from Zinc and are https only. No referrer is sent, so the store
// never learns which page (and which round) showed its picture.
export function IdeaPhoto({ url, title, className }: { url: string | null; title: string; className?: string }) {
  const box = cn("size-14 flex-none overflow-hidden rounded-lg border border-border bg-muted", className);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (url && failedUrl !== url) {
    // A plain <img>: next/image would fetch it through our server, which the store would see.
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt={title}
        referrerPolicy="no-referrer"
        loading="lazy"
        ref={(img) => {
          if (img && isBlankPhoto(img)) setFailedUrl(url);
        }}
        onLoad={(e) => isBlankPhoto(e.currentTarget) && setFailedUrl(url)}
        onError={() => setFailedUrl(url)}
        className={cn(box, "object-contain bg-white")}
      />
    );
  }
  return (
    <span role="img" aria-label={title} className={cn(box, "flex items-center justify-center")}>
      <GiftTag className="w-3/4" />
    </span>
  );
}
