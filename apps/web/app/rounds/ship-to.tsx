"use client";

import { checkAddress, type AddressField, possessive } from "@gifts-af/core";
import { AddressForm, type AddressValues } from "@/components/address/address-form";

// Where a gift ships, on the confirm and fix pages (ALL-29 AC-10, AC-15a; ALL-41 "Where it goes";
// D38, T61). The page reads only city and state for the choices. The street goes to the server
// only when it was typed on the page (for the person, for me, or "Another address"), and is
// checked there again.

/** The person's address as the choices show it: a list owner's shared one, or a complete one saved here. */
export type RecipientAddress = { kind: "shared"; city: string; state: string } | { kind: "own"; city: string; state: string } | { kind: "none" };
export type Place = { city: string; state: string };
/**
 * An address typed under the person's or my own choice ships there and is saved with the
 * purchase, so a buyer with none saved never has to leave the page for one.
 */
export type ShipChoice =
  | { kind: "recipient"; address?: AddressValues }
  | { kind: "buyer"; address?: AddressValues }
  | { kind: "other"; address: AddressValues; saveToPerson: boolean };

const FIELDS: AddressField[] = ["firstName", "lastName", "line1", "line2", "city", "state", "zip"];
export const EMPTY_ADDRESS: AddressValues = { firstName: "", lastName: "", line1: "", line2: "", city: "", state: "", zip: "" };

export const place = (p: Place) => `${p.city}, ${p.state}`;

/** The choice, as the buy and replace actions read it. */
export function putShipTo(form: FormData, choice: ShipChoice): void {
  form.set("shipTo", choice.kind);
  if (!choice.address) return;
  for (const f of FIELDS) form.set(f, choice.address[f]);
  if (choice.kind === "other" && choice.saveToPerson) form.set("saveToPerson", "1");
}

/** True when the choice has nowhere to ship yet, so Buy can't go ahead without asking. */
export function needsAddress(choice: ShipChoice, recipient: RecipientAddress, buyer: Place | null): boolean {
  if (choice.kind === "recipient") return !choice.address && recipient.kind === "none";
  if (choice.kind === "buyer") return !choice.address && buyer === null;
  return false;
}

/** "Mom · Portland, OR", for the Ships to row; "Add Mom's address" when there's none yet. */
export function shipsToLabel(choice: ShipChoice, personName: string, recipient: RecipientAddress, buyer: Place | null): string {
  if (choice.kind === "other") return `${choice.address.firstName} ${choice.address.lastName} · ${place(choice.address)}`;
  if (choice.kind === "buyer") {
    const at = choice.address ?? buyer;
    return at ? `You · ${place(at)}` : "Add your address";
  }
  const at = choice.address ?? (recipient.kind === "none" ? null : recipient);
  return at ? `${personName} · ${place(at)}` : `Add ${possessive(personName)} address`;
}

export const personAddressHref = (personId: string, next: string) => `/people/${personId}/address?open=1&next=${encodeURIComponent(next)}`;
export const myAddressHref = (next: string) => `/settings/address?next=${encodeURIComponent(next)}`;

/**
 * "Another address": the app's address form, checked here so mistakes show by their fields,
 * and kept on the page until Buy. Saving it to the person is offered only when no list owner
 * shares an address for them (T61). With `saveLine` set, the save isn't a choice: the line says
 * where it will be saved instead of the checkbox, and `null` promises nothing.
 */
export function OtherAddressForm({
  start,
  personName,
  canSave,
  saveToPerson,
  onSaveToPerson,
  saveLine,
  submitLabel,
  onUse,
  onCancel,
}: {
  start: AddressValues;
  personName: string;
  /** The "Save as" checkbox; left out where the save isn't a choice. */
  canSave?: boolean;
  saveToPerson?: boolean;
  onSaveToPerson?: (v: boolean) => void;
  saveLine?: string | null;
  submitLabel: string;
  onUse: (address: AddressValues) => Promise<void> | void;
  onCancel: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      {typeof saveLine === "string" && <p className="rounded-lg bg-accent px-2.5 py-1.5 text-[13px] text-accent-foreground">{saveLine}</p>}
      {saveLine === undefined && canSave && onSaveToPerson && (
        <label className="flex min-h-11 items-center gap-3 text-[15px]">
          <input
            type="checkbox"
            checked={saveToPerson ?? false}
            onChange={(e) => onSaveToPerson(e.target.checked)}
            className="size-5 flex-none accent-primary"
          />
          {`Save as ${possessive(personName)} address`}
        </label>
      )}
      <AddressForm
        start={start}
        submitLabel={submitLabel}
        save={async (form) => {
          const draft = Object.fromEntries(FIELDS.map((f) => [f, String(form.get(f) ?? "")])) as AddressValues;
          const checked = checkAddress(draft);
          if (!checked.ok) return { ok: false, error: "Check the address.", fields: checked.errors };
          await onUse(draft);
          return { ok: true };
        }}
        onDone={onCancel}
      />
    </div>
  );
}
