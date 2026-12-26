import { occasionWords, type RevealOccasion } from "@gifts-af/core";

// How revealed gifts read on My list and the shared list (planning decision 73).

export type ArchivedGift = {
  id: string;
  name: string;
  priceCents: number;
  imageUrl: string | null;
  productUrl: string | null;
  from: string;
};
export type ArchiveGroup = { label: string; gifts: ArchivedGift[] };

type GiftRow = { id: string; name: string; price_cents: number; image_url: string | null; product_url: string | null; from: string };
/** One reveal from lists.my_archive(). */
export type MyReveal = {
  id: string;
  kind: string;
  first_day: string;
  cutoff: string;
  occasions: string[];
  late: boolean;
  seen: boolean;
  gifts: GiftRow[];
};
/** One gift from get_shared_list's `archived`. */
export type SharedArchivedRow = GiftRow & { occasions: string[]; year: number };

const toGift = (r: GiftRow): ArchivedGift => ({
  id: r.id,
  name: r.name,
  priceCents: r.price_cents,
  imageUrl: r.image_url,
  productUrl: r.product_url,
  from: r.from,
});

/** "Birthday and Christmas 2026". */
function label(occasions: string[], year: number | string): string {
  const words = occasionWords(occasions as RevealOccasion[]);
  return `${words.charAt(0).toUpperCase()}${words.slice(1)} ${year}`;
}

export function groupsFromMyArchive(reveals: MyReveal[]): ArchiveGroup[] {
  return reveals
    .filter((r) => r.gifts.length > 0)
    .map((r) => ({ label: label(r.occasions, r.first_day.slice(0, 4)), gifts: r.gifts.map(toGift) }));
}

/** The shared list's rows come newest reveal first; a new label starts a new group. */
export function groupsFromShared(rows: SharedArchivedRow[]): ArchiveGroup[] {
  const groups: ArchiveGroup[] = [];
  for (const row of rows) {
    const l = label(row.occasions, row.year);
    const last = groups.at(-1);
    if (last?.label === l) last.gifts.push(toGift(row));
    else groups.push({ label: l, gifts: [toGift(row)] });
  }
  return groups;
}

/**
 * The pop-up for every reveal the owner hasn't seen, newest first, in one greeting. A late reveal
 * (made long after its day) is never announced; closing the pop-up marks it seen with the rest.
 */
export function unseenReveal(reveals: MyReveal[]): { greeting: string; gifts: ArchivedGift[] } | null {
  const shown = reveals.filter((r) => !r.seen && !r.late && r.gifts.length > 0).sort((a, b) => b.cutoff.localeCompare(a.cutoff));
  if (shown.length === 0) return null;
  const occasions = [...new Set(shown.flatMap((r) => r.occasions))] as RevealOccasion[];
  return { greeting: `Hope you had a great ${occasionWords(occasions)}!`, gifts: shown.flatMap((r) => r.gifts.map(toGift)) };
}
