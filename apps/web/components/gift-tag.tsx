import { AF, AF_ON_TAG, TAG_TILT, TAG_WITH_HEART } from "@/lib/logo-art";
import { cn } from "@/lib/utils";

/**
 * The GiftsAF tag, standing in wherever a gift has no usable photo, so nobody ever
 * sees a broken or missing image (owner, 2026-11-28). Decorative: the gift's name is
 * always shown or announced next to it.
 */
export function GiftTag({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" data-testid="gift-photo-placeholder" viewBox="-4 -6 84 52" className={cn("opacity-90", className)}>
      <g transform={`rotate(${TAG_TILT} 38 20)`}>
        <path d={TAG_WITH_HEART} fillRule="evenodd" className="fill-sticker" />
        <path d={AF} transform={AF_ON_TAG} fillRule="evenodd" className="fill-sticker-foreground" />
      </g>
    </svg>
  );
}

/** Amazon answers a missing photo with a 1x1 GIF and HTTP 200, so onError never fires. */
export const isBlankPhoto = (img: HTMLImageElement) => img.complete && img.naturalWidth <= 1;
