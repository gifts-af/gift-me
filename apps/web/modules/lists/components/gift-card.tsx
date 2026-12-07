import { Check, Pencil, Star, X } from "lucide-react";
import { useState, type ReactNode, type SyntheticEvent } from "react";
import type { Gift } from "@/modules/lists/lib/lists";
import { storeName } from "@/modules/lists/lib/product-link";
import { formatCents } from "@/modules/lists/lib/format";
import { GiftTag } from "@/components/gift-tag";

/**
 * `onView`, when given, intercepts the product link (the shared list asks
 * "are you going to buy?" first). `actions` renders under the details, e.g.
 * a gift's claim status.
 */
export type GiftCardProps<G extends Gift = Gift> = {
  gift: G;
  onRemove?: (id: string) => void;
  onView?: (gift: G) => void;
  // My list only: tapping anywhere on the card opens the gift for editing.
  onEdit?: (gift: G) => void;
  // My list only: the star toggles the gift as a favorite. Without it, a
  // favorite shows a plain star, as on a shared list.
  onFavorite?: (gift: G) => void;
  // At the favorites limit: an unstarred gift can't be starred, but a
  // favorite can always be un-starred.
  favoriteDisabled?: boolean;
  actions?: ReactNode;
  // Shared list only: covers the photo so a claimed gift reads as taken at a glance.
  claimedLabel?: string;
};

export default function GiftCard<G extends Gift>({
  gift,
  onRemove,
  onView,
  onEdit,
  onFavorite,
  favoriteDisabled = false,
  actions,
  claimedLabel,
}: GiftCardProps<G>) {
  // Never reassign img.src inside onError: if the fallback also fails the
  // handler re-fires on the new src and loops. Track a flag instead.
  const [imageFailed, setImageFailed] = useState(false);
  const showImage = gift.imageUrl && !imageFailed;

  // Amazon's P/{ASIN}.01._SCLZZZZZZZ_.jpg CDN returns a 1x1 GIF for ASINs
  // it doesn't have a product photo for -- HTTP 200, so onError never fires.
  // Treat any tiny image as absent, so the placeholder shows instead of an
  // empty box.
  function handleLoad(event: SyntheticEvent<HTMLImageElement>) {
    if (event.currentTarget.naturalWidth <= 1) setImageFailed(true);
  }

  return (
    <article
      className={`relative flex h-full min-w-0 flex-col gap-1 rounded-lg border px-2 pb-3 pt-2 ${gift.favorite ? "bg-favorite" : "bg-card"}`}
      data-favorite={gift.favorite || undefined}
    >
      <div className="relative mb-1 grid aspect-[4/3] w-full place-items-center overflow-hidden rounded-md bg-muted">
        {showImage ? (
          // Decorative: the name is visible text directly below, and alt={name}
          // would make a screen reader announce it twice.
          <img
            src={gift.imageUrl ?? undefined}
            alt=""
            className="h-full w-full object-contain"
            onLoad={handleLoad}
            onError={() => setImageFailed(true)}
          />
        ) : (
          // No photo: the GiftsAF tag stands in, so the card never looks broken (owner,
          // 2026-11-28). Decorative: the gift's name is the visible text below.
          <GiftTag className="w-2/5 max-w-24" />
        )}
        {/* Hidden from screen readers: the claim line under the details already says it. */}
        {claimedLabel && (
          <div data-testid="claimed-overlay" aria-hidden="true" className="absolute inset-0 grid place-items-center bg-background/70">
            <span className="inline-flex items-center gap-1 rounded-full bg-foreground px-3 py-1 text-[13px] font-semibold text-background">
              <Check className="size-3.5" aria-hidden="true" />
              {claimedLabel}
            </span>
          </div>
        )}
      </div>

      <h3 className="text-[15px] font-semibold [overflow-wrap:anywhere]">{gift.name}</h3>
      <p className="num text-[15px] font-semibold">{formatCents(gift.priceCents)}</p>
      {gift.note && (
        <p className="whitespace-pre-line text-[13px] text-muted-foreground [overflow-wrap:anywhere]">
          “{gift.note}”
        </p>
      )}
      {gift.unavailable && (
        // A purchase found the store no longer sells it (T128): Buy isn't offered for it. The owner
        // fixes it with a new link, which the Edit button's whole-card cover already opens.
        <div className="text-[13px]">
          <p className="font-semibold text-destructive">
            {(gift.productUrl && storeName(gift.productUrl)) || "The store"} isn&apos;t selling this any more.
          </p>
          {onEdit && <p className="text-muted-foreground">Edit it to add a new link.</p>}
        </div>
      )}
      {gift.productUrl && (
        <a
          className="relative z-10 self-start text-[13px] text-muted-foreground underline underline-offset-[3px] hover:text-foreground"
          href={gift.productUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={
            onView &&
            ((event) => {
              event.preventDefault();
              onView(gift);
            })
          }
        >
          View on {storeName(gift.productUrl)}
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      )}
      {actions && <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">{actions}</div>}

      {/* Its ::after covers the whole card, so a tap anywhere edits; the link
          and Remove sit above it and keep their own jobs. */}
      {onEdit && (
        <button
          type="button"
          className="mt-auto inline-flex min-h-11 items-center gap-1.5 self-start pt-1 text-[13px] font-semibold text-primary after:absolute after:inset-0 after:rounded-lg after:content-[''] hover:underline focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
          onClick={() => onEdit(gift)}
          aria-label={`Edit ${gift.name}`}
        >
          <Pencil className="size-3.5" aria-hidden="true" />
          Edit
        </button>
      )}

      {/* Top left, opposite Remove, and above the Edit button's whole-card cover. */}
      {onFavorite ? (
        <button
          type="button"
          className="absolute left-1 top-1 z-10 grid size-11 place-items-center rounded-full bg-background/90 hover:bg-muted disabled:opacity-40 disabled:hover:bg-background/90"
          onClick={() => onFavorite(gift)}
          disabled={favoriteDisabled && !gift.favorite}
          aria-pressed={gift.favorite}
          aria-label={gift.favorite ? `Remove ${gift.name} from favorites` : `Mark ${gift.name} as a favorite`}
        >
          <FavoriteStar on={gift.favorite} />
        </button>
      ) : (
        gift.favorite && (
          <span
            role="img"
            aria-label="Favorite"
            className="absolute left-1 top-1 grid size-11 place-items-center rounded-full bg-background/90"
          >
            <FavoriteStar on />
          </span>
        )
      )}

      {/* Absent on a shared list, which is read-only. */}
      {onRemove && (
        <button
          type="button"
          className="absolute right-1 top-1 z-10 grid size-11 place-items-center rounded-full bg-background/90 hover:bg-muted"
          onClick={() => onRemove(gift.id)}
          aria-label={`Remove ${gift.name} from your list`}
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      )}
    </article>
  );
}

// Filled yellow with a dark outline when on, so it reads on any photo and in
// both themes; an outline only when off.
function FavoriteStar({ on }: { on: boolean }) {
  return <Star className={`size-5 text-foreground ${on ? "fill-sticker" : ""}`} aria-hidden="true" />;
}
