import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { SharedSize } from "@/lib/size-kinds";
import type { Gift } from "@/modules/lists/lib/lists";
import { storeName } from "@/modules/lists/lib/product-link";
import Modal from "./modal";
import SizesPanel from "./sizes-panel";

/**
 * Shown before opening a gift's product page: for an unclaimed gift, a
 * reminder to come back and claim it; for one someone else claimed, a warning
 * that buying it means a second one. The "go" choice is a real link so the
 * new tab isn't eaten by a popup blocker.
 */
export type ViewDialogProps = {
  gift: Pick<Gift, "name" | "productUrl">;
  // The owner's shared sizes, null until they've loaded or when the read failed.
  sizes?: SharedSize[] | null;
  ownerName?: string | null;
  // The name of whoever else claimed it; null when nobody has.
  claimedBy?: string | null;
  // Buy through GiftsAF when the gift's row has it (T111), shown first: `onBuy` runs the row's Buy,
  // `busy` while a price is being checked.
  buy?: { onBuy: () => void; busy: boolean } | null;
  onClose: () => void;
};

export default function ViewDialog({ gift, sizes = null, ownerName = null, claimedBy = null, buy = null, onClose }: ViewDialogProps) {
  // Taken when the box opens: sizes landing later must not push the buttons down under a thumb.
  const [opened] = useState(sizes);
  const store = storeName(gift.productUrl ?? "");
  if (claimedBy !== null) {
    return (
      <Modal labelledBy="view-dialog-title" describedBy="view-dialog-desc" onClose={onClose}>
        <h2 id="view-dialog-title" className="text-[17px] font-semibold">
          Already claimed
        </h2>
        <p id="view-dialog-desc" className="text-[15px] text-muted-foreground">
          This gift was claimed by <strong className="font-semibold text-foreground">{claimedBy}</strong>, so if you buy it
          too, there’ll be two.
        </p>
        {/* Pale red, not the usual teal: going ahead here means a second one. */}
        <Button
          asChild
          className="w-full whitespace-normal bg-destructive/10 text-center text-destructive hover:bg-destructive/15"
        >
          <a href={gift.productUrl ?? undefined} target="_blank" rel="noopener noreferrer" onClick={onClose}>
            Open on {store} anyway
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </Button>
        {/* Focus starts here, so Enter doesn't go straight to buying a second one. */}
        <Button type="button" variant="link" size="sm" className="px-1 self-center" onClick={onClose} data-autofocus>
          Cancel
        </Button>
      </Modal>
    );
  }
  return (
    <Modal labelledBy="view-dialog-title" describedBy="view-dialog-desc" onClose={onClose}>
      <h2 id="view-dialog-title" className="text-[17px] font-semibold">
        Going to buy it?
      </h2>
      <p id="view-dialog-desc" className="text-[15px] text-muted-foreground">
        {buy
          ? `Buy it through GiftsAF, or on ${store} and claim it here so nobody else buys it too.`
          : `If you buy ${gift.name}, come back and claim it, so nobody else buys it too.`}
      </p>
      <SizesPanel sizes={opened} name={ownerName} giftName={gift.name} />
      {buy && (
        // A button, never a link: its tap checks a price (T80).
        <Button
          type="button"
          className="w-full"
          disabled={buy.busy}
          aria-busy={buy.busy}
          aria-label={`Buy ${gift.name}`}
          onClick={() => {
            onClose();
            buy.onBuy();
          }}
        >
          Buy
        </Button>
      )}
      <Button asChild variant={buy ? "outline" : "default"} className="w-full whitespace-normal text-center">
        <a href={gift.productUrl ?? undefined} target="_blank" rel="noopener noreferrer" onClick={onClose}>
          Open on {store}, and I’ll claim it if I buy it
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      </Button>
      <Button type="button" variant="link" size="sm" className="px-1 self-center" onClick={onClose}>
        Cancel
      </Button>
    </Modal>
  );
}
