import { useState, type FormEvent } from "react";
import { cleanLink, extractAsin, isAmazonHost, storeName } from "@gifts-af/core/store-page/link";
import { Button } from "@/components/ui/button";
import type { Gift } from "@/modules/lists/lib/lists";
import { centsToInputValue, parsePriceToCents } from "@/modules/lists/lib/format";
import { MAX_NAME_LENGTH, MAX_NOTE_LENGTH, MAX_URL_LENGTH } from "@/modules/lists/lib/limits";
import Modal from "./modal";
import { inputClass, labelClass } from "./ui";

/**
 * Edits a gift on My list: its name, price, link and note. Nothing changes until
 * Save; Cancel, Esc or a tap outside drops the changes. It shows only what
 * the owner wrote, never whether the gift is claimed (planning decision 39).
 */
export type EditGiftDialogProps = {
  gift: Gift;
  onSave: (gift: Gift) => void;
  onClose: () => void;
};

type Errors = { name?: string; price?: string; link?: string };

/**
 * The link as typed: unchanged, none, or a new web link, cleaned as adding a gift cleans one
 * (cleanLink: no sign-in details, tracking or #part), with the ASIN read from it when it's an
 * Amazon one (the old ASIN would name the old product). Null when it isn't a web link or is too
 * long to keep. A new link clears the store-no-longer-sells-it mark (T128); the database clears it
 * too. The photo stays: it's the owner's to change by adding the gift again.
 */
function readLink(typed: string, gift: Gift): Partial<Gift> | null {
  const trimmed = typed.trim();
  if (trimmed === (gift.productUrl ?? "")) return {};
  if (trimmed === "") return { productUrl: null, asin: null, unavailable: false };
  let url: URL;
  try {
    url = new URL(cleanLink(trimmed));
  } catch {
    return null;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.href.length > MAX_URL_LENGTH) return null;
  return { productUrl: url.href, asin: isAmazonHost(url.hostname) ? extractAsin(url.pathname) : null, unavailable: false };
}

export default function EditGiftDialog({ gift, onSave, onClose }: EditGiftDialogProps) {
  const [name, setName] = useState(gift.name);
  const [price, setPrice] = useState(centsToInputValue(gift.priceCents));
  const [note, setNote] = useState(gift.note ?? "");
  const [link, setLink] = useState(gift.productUrl ?? "");
  const [errors, setErrors] = useState<Errors>({});

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = name.trim();
    const priceCents = parsePriceToCents(price);
    const next: Errors = {};
    if (!trimmedName) next.name = "Give the gift a name.";
    if (price.trim() === "") next.price = "Add a price.";
    else if (priceCents === null) next.price = "Enter a price like 24.99.";
    const newLink = readLink(link, gift);
    if (newLink === null) next.link = "Paste a web link (https://…).";
    if (next.name || next.price || next.link || priceCents === null || newLink === null) {
      setErrors(next);
      return;
    }
    onSave({ ...gift, name: trimmedName, priceCents, note: note.trim() || null, ...newLink });
  }

  return (
    <Modal labelledBy="edit-gift-title" onClose={onClose}>
      <h2 id="edit-gift-title" className="text-[17px] font-semibold">
        Edit gift
      </h2>
      {gift.unavailable && (
        <p className="text-[13px] font-semibold text-destructive">
          {(gift.productUrl && storeName(gift.productUrl)) || "The store"} isn&apos;t selling this any more. Paste a link to where it&apos;s sold now.
        </p>
      )}
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="edit-gift-name" className={labelClass}>
            Name
          </label>
          <input
            id="edit-gift-name"
            type="text"
            className={inputClass}
            value={name}
            maxLength={MAX_NAME_LENGTH}
            onChange={(event) => setName(event.target.value)}
            aria-invalid={errors.name ? "true" : undefined}
            aria-describedby={errors.name ? "edit-gift-name-error" : undefined}
          />
          {errors.name && <FieldError id="edit-gift-name-error">{errors.name}</FieldError>}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="edit-gift-price" className={labelClass}>
            Price
          </label>
          <div className="relative max-w-40">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true">
              $
            </span>
            <input
              id="edit-gift-price"
              type="text"
              inputMode="decimal"
              placeholder="24.99"
              className={`${inputClass} num pl-7`}
              value={price}
              onChange={(event) => setPrice(event.target.value)}
              aria-invalid={errors.price ? "true" : undefined}
              aria-describedby={errors.price ? "edit-gift-price-error" : undefined}
            />
          </div>
          {errors.price && <FieldError id="edit-gift-price-error">{errors.price}</FieldError>}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="edit-gift-link" className={labelClass}>
            Link <span className="font-normal text-muted-foreground">Optional</span>
          </label>
          <input
            id="edit-gift-link"
            type="url"
            inputMode="url"
            className={inputClass}
            value={link}
            placeholder="https://"
            onChange={(event) => setLink(event.target.value)}
            aria-invalid={errors.link ? "true" : undefined}
            aria-describedby={errors.link ? "edit-gift-link-error" : undefined}
          />
          {errors.link && <FieldError id="edit-gift-link-error">{errors.link}</FieldError>}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="edit-gift-note" className={labelClass}>
            Note <span className="font-normal text-muted-foreground">Optional</span>
          </label>
          <textarea
            id="edit-gift-note"
            rows={3}
            className={`${inputClass} resize-y`}
            value={note}
            maxLength={MAX_NOTE_LENGTH}
            placeholder="Size M, the grey ones"
            onChange={(event) => setNote(event.target.value)}
            aria-describedby="edit-gift-note-hint"
          />
          <p id="edit-gift-note-hint" className="text-[13px] text-muted-foreground">
            Shown to people you share your list with.
          </p>
        </div>

        <div className="flex items-center gap-3 pt-1">
          <Button type="submit">Save</Button>
          <Button type="button" variant="link" size="sm" className="px-1" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function FieldError({ id, children }: { id: string; children: string }) {
  return (
    <p className="text-[13px] font-normal text-destructive" id={id}>
      {children}
    </p>
  );
}
