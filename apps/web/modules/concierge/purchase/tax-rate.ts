// The tax rate for where a gift goes. The database picks it (concierge.tax_rate_bps: the
// buyer's own past order to that ZIP, else the state's rate plus a safety buffer, else the
// flat setting); this only says which place to ask about. A list owner's shared address is
// asked as theirs, so an order to it teaches a rate for it alone and nobody can learn a list
// owner's ZIP by typing ZIPs and watching totals (T61, D38). Nothing here leaves the app (T42).
import { checkAddress, isShippableAddress, type TaxRate, type TaxSource } from "@gifts-af/core";
import type { DbDeps } from "../zinc/types";
import type { Destination } from "./approve";
import { concierge, fail, recipientAddress } from "./store";

export type TaxPlace = { state: string; zip: string; sharedOwnerId: string | null };

const SOURCES: readonly TaxSource[] = ["learned", "state", "flat"];

/** The rate for `place` (null: no address, the flat rate), as the database picks it for this buyer. */
export async function taxRateFor(deps: DbDeps, userId: string, place: TaxPlace | null): Promise<TaxRate> {
  const { data, error } = await concierge(deps).rpc("tax_rate_bps", {
    p_user_id: userId,
    // The generated types say string; the function takes null for "no address".
    p_state: (place?.state ?? null) as string,
    p_zip: (place?.zip ?? null) as string,
    p_owner_id: (place?.sharedOwnerId ?? null) as string,
  });
  if (error) fail("Reading the tax rate failed", error);
  const row = Array.isArray(data) ? data[0] : null;
  if (!row || !Number.isInteger(row.rate_bps) || !SOURCES.includes(row.source as TaxSource)) {
    throw new Error("Reading the tax rate failed: no usable row");
  }
  return { bps: row.rate_bps, source: row.source as TaxSource };
}

/** Where an order's destination is, for its rate. Only a shared address carries its owner. */
export function destinationPlace(d: Destination): TaxPlace {
  return {
    state: d.address.state,
    zip: d.address.zip,
    sharedOwnerId: d.address_source === "shared" ? d.address_owner_id : null,
  };
}

/** The person's current address (a list owner's shared one first), for their rate; null unless it can ship. */
export async function personTaxPlace(deps: DbDeps, personId: string): Promise<TaxPlace | null> {
  const a = await recipientAddress(deps, personId);
  if (!a || !isShippableAddress(a.draft)) return null;
  const checked = checkAddress(a.draft);
  if (!checked.ok) return null;
  return { state: checked.value.state, zip: checked.value.zip, sharedOwnerId: a.source === "shared" ? a.ownerId : null };
}
