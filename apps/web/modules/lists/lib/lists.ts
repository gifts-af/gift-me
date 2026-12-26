import type { SupabaseClient } from "@supabase/supabase-js";
import { unstable_rethrow } from "next/navigation";
import { errorFields, logEvent } from "@/lib/log";
import { createClient } from "@/lib/supabase/server";
import { SIZE_KINDS, type SharedSize, type SizeKind } from "@/lib/size-kinds";
import { groupsFromMyArchive, groupsFromShared, unseenReveal, type ArchiveGroup, type ArchivedGift, type MyReveal, type SharedArchivedRow } from "./reveal-view";

export { DEFAULT_LIST_TITLE } from "./list-title";

// The shape the gift components already work with (see modules/lists/components).
export type Gift = {
  id: string;
  name: string;
  priceCents: number;
  imageUrl: string | null;
  productUrl: string | null;
  asin: string | null;
  source: string;
  addedAt: number;
  // The owner's note, shown on the shared list; null when there's none.
  note: string | null;
  // One of the owner's favorites (T107): tinted everywhere, first on a friend's view.
  favorite: boolean;
  // A purchase found the store no longer sells it (T128): no Buy, until the owner gives it a new
  // link. Left out when it's buyable as far as we know.
  unavailable?: boolean;
};

// `version` is the list's updated_at as Postgres prints it. It stays a string
// end to end: a JS Date keeps only milliseconds, and every save is checked
// against it to the microsecond (lists.save_list_checked, ALL-127).
export type ListInfo = { id: string; title: string; shareToken: string; version: string };

export type MyList = {
  user: { email: string | null };
  list: ListInfo | null;
  items: Gift[];
  // Set when the saved list couldn't be read. The app still renders, but
  // saving is blocked: a save now would start a second, near-empty list.
  loadError: string | null;
};

export type ListItemRow = {
  id: string;
  name: string;
  price_cents: number;
  image_url: string | null;
  product_url: string | null;
  asin: string | null;
  source: string;
  added_at: string;
  note: string | null;
  favorite?: boolean | null;
  // The owner's own read selects the column; the list functions answer a yes or no (T128).
  unavailable_at?: string | null;
  unavailable?: boolean | null;
};

export const LIST_ITEM_COLUMNS =
  "id, name, price_cents, image_url, product_url, asin, source, added_at, note, favorite, unavailable_at";

export function rowToGift(row: ListItemRow): Gift {
  return {
    id: row.id,
    name: row.name,
    priceCents: row.price_cents,
    imageUrl: row.image_url,
    productUrl: row.product_url,
    asin: row.asin,
    source: row.source,
    addedAt: Date.parse(row.added_at),
    note: row.note ?? null,
    favorite: row.favorite === true,
    ...(row.unavailable === true || row.unavailable_at ? { unavailable: true } : {}),
  };
}

const LOAD_ERROR = "We couldn't load your saved list, so saving is paused. Refresh to try again.";

/**
 * A list with its gifts and version, read in one query so the version matches
 * the gifts. With no id, the caller's oldest list: a user may own several, and
 * until the UI can switch between them the oldest is "the" list. RLS keeps it
 * to the caller's own.
 */
export async function readList(
  db: SupabaseClient,
  listId: string | null,
): Promise<{ ok: true; list: ListInfo | null; items: Gift[] } | { ok: false }> {
  const base = db
    .schema("lists")
    .from("lists")
    .select(`id, title, share_token, version:updated_at::text, list_items(${LIST_ITEM_COLUMNS})`)
    .order("position", { referencedTable: "list_items", ascending: true });
  const query = listId ? base.eq("id", listId) : base.order("created_at", { ascending: true }).limit(1);
  const { data, error } = await query.maybeSingle();
  if (error) {
    // E6: ids and the code only; the message can quote the query.
    const code = typeof error.code === "string" ? error.code : null;
    logEvent("list_read_failed", { list_id: listId, code });
    return { ok: false };
  }
  if (!data) return { ok: true, list: null, items: [] };
  const row = data as {
    id: string;
    title: string;
    share_token: string;
    version: string;
    list_items: ListItemRow[] | null;
  };
  return {
    ok: true,
    list: { id: row.id, title: row.title, shareToken: row.share_token, version: row.version },
    items: (row.list_items ?? []).map(rowToGift),
  };
}

/**
 * The signed-in user's list, or null for a guest. A database failure is
 * reported through loadError rather than thrown, so one bad query can't take
 * the whole page down.
 */
export async function getMyList(): Promise<MyList | null> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const claims = auth?.claims;
  if (!claims) return null;

  const user = { email: typeof claims.email === "string" ? claims.email : null };
  const read = await readList(supabase, null);
  if (!read.ok) return { user, list: null, items: [], loadError: LOAD_ERROR };
  return { user, list: read.list, items: read.items, loadError: null };
}

/**
 * How many gifts are on the signed-in user's list, for the "You" card on Give.
 * 0 with no list yet; null only when it can't be read, so a failed read never
 * looks like an empty list.
 */
export async function getMyListSummary(): Promise<{ count: number } | null> {
  const supabase = await createClient();
  const { data: list, error } = await supabase
    .schema("lists")
    .from("lists")
    .select("id, list_items(count)")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) {
    logEvent("lists.summary_failed", errorFields(error));
    return null;
  }
  if (!list) return { count: 0 };
  const counted = list.list_items as unknown as { count: number }[];
  return { count: counted[0]?.count ?? 0 };
}

export type GiftClaim = {
  // Shown to everyone with the link: a guest's own name, or a user's
  // display name ("Someone" if they have none, never an email).
  name: string;
  // The viewer made this claim while signed in, so they may take it back.
  mine: boolean;
};

export type SharedGift = Gift & { claim: GiftClaim | null };

export type SharedList = {
  title: string;
  // Whether the add/link card shows (app_settings.list_link_card_enabled,
  // AC-25). From the database, because a signed-out visitor can't read settings.
  cardEnabled: boolean;
  // The owner's display name; null when they have none or the card is off
  // (app_settings.list_link_card_enabled, ALL-123).
  ownerName: string | null;
  // The viewer's own person already linked to this list, if any.
  linkedPerson: { id: string; name: string } | null;
  // True when the viewer owns the list; the share page asks before showing it.
  isOwner: boolean;
  // `name` is what a claim by this viewer would show; null for guests.
  viewer: { signedIn: boolean; name: string | null };
  items: SharedGift[];
  // Gifts revealed after past occasions, newest first (planning decision 73).
  archived?: ArchiveGroup[];
};

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The list behind a share link, or null if there isn't one. Readable by
 * anyone holding the token, signed in or not, through get_shared_list; RLS
 * still keeps the tables themselves owner-only.
 */
export async function getSharedList(token: string): Promise<SharedList | null> {
  // A malformed token would fail Postgres's uuid cast; it's just a bad link.
  if (!UUID_PATTERN.test(token)) return null;

  const supabase = await createClient();
  const { data, error } = await supabase.schema("lists").rpc("get_shared_list", { p_token: token });
  if (error) {
    logEvent("lists.shared_list_failed", errorFields(error));
    throw new Error("Couldn't load that list.");
  }
  if (!data) return null;

  const shared = data as {
    title: string;
    is_owner: boolean;
    card_enabled?: boolean;
    owner_name?: string | null;
    linked_person?: { id: string; name: string } | null;
    viewer?: { signed_in?: boolean; name?: string | null };
    items: (ListItemRow & { claim?: GiftClaim | null })[];
    archived?: SharedArchivedRow[];
  };
  return {
    title: shared.title,
    cardEnabled: shared.card_enabled === true,
    ownerName: shared.owner_name ?? null,
    linkedPerson: shared.linked_person ?? null,
    isOwner: shared.is_owner === true,
    viewer: {
      signedIn: shared.viewer?.signed_in === true,
      name: shared.viewer?.name ?? null,
    },
    items: (shared.items ?? []).map((row) => ({
      ...rowToGift(row),
      claim: row.claim ? { name: row.claim.name, mine: row.claim.mine === true } : null,
    })),
    archived: groupsFromShared(shared.archived ?? []),
  };
}

export type MyReveals = { unseen: { greeting: string; gifts: ArchivedGift[] } | null; groups: ArchiveGroup[] };

/**
 * The signed-in owner's reveals: the pop-up for any not seen yet, and the Claimed section. A
 * failed read shows neither, never stopping the list (logged with the user id only).
 */
export async function getMyReveals(userId: string): Promise<MyReveals> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.schema("lists").rpc("my_archive");
    if (error) throw error;
    const reveals = (data ?? []) as unknown as MyReveal[];
    return { unseen: unseenReveal(reveals), groups: groupsFromMyArchive(reveals) };
  } catch (error) {
    unstable_rethrow(error);
    logEvent("lists.reveals_unreadable", { user_id: userId, ...errorFields(error) });
    return { unseen: null, groups: [] };
  }
}

/**
 * The share token of the list the signed-in user's person is linked to, or
 * null when unlinked (or not theirs). The generated type says string; the
 * function returns null when there is no link.
 */
export async function getPersonShareToken(personId: string): Promise<string | null> {
  if (!UUID_PATTERN.test(personId)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.schema("lists").rpc("person_share_token", { p_person_id: personId });
  if (error) {
    logEvent("person_share_token_failed", { person_id: personId, code: typeof error.code === "string" ? error.code : null });
    return null;
  }
  return (data as string | null) ?? null;
}

// How many photos fit beside the link on a person's page.
const PERSON_LIST_PHOTOS = 3;

/** A gift's photo, and which gift it is. */
export type ListPhoto = { giftId: string; name: string; url: string };

/**
 * The first few photos on the list the signed-in user's person is linked to,
 * in list order, leaving out claimed gifts: a photo of one would sell a gift
 * that's taken. None when unlinked or unreadable: the page only decorates its
 * link to the list with them.
 */
export async function getPersonListPhotos(personId: string): Promise<ListPhoto[]> {
  if (!UUID_PATTERN.test(personId)) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.schema("lists").rpc("person_list", { p_person_id: personId });
  if (error) {
    logEvent("person_list_photos_failed", { person_id: personId, code: typeof error.code === "string" ? error.code : null });
    return [];
  }
  const items = (data as { items?: { id: string; name: string; image_url: string | null; claimed: boolean }[] } | null)?.items ?? [];
  const photos: ListPhoto[] = [];
  for (const { id, name, image_url: url, claimed } of items) {
    if (photos.length === PERSON_LIST_PHOTOS) break;
    if (url && !claimed && !photos.some((photo) => photo.url === url)) photos.push({ giftId: id, name, url });
  }
  return photos;
}

/**
 * The birthday the owner of a current link saved to share, for the Add form.
 * Null when there's none, or the read failed: the form then starts empty.
 */
export async function getOwnerBirthday(token: string): Promise<{ month: number; day: number } | null> {
  if (!UUID_PATTERN.test(token)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.schema("lists").rpc("owner_birthday", { p_token: token });
  if (error) {
    logEvent("lists.owner_birthday_failed", { code: typeof error.code === "string" ? error.code : null });
    return null;
  }
  const { month, day } = (data ?? {}) as { month?: unknown; day?: unknown };
  return typeof month === "number" && typeof day === "number" ? { month, day } : null;
}

/**
 * The sizes the owner of a current link shares with people who claim from it, in kind order.
 * Empty when there are none, the token is bad, or the read failed: the boxes then show no panel.
 */
export async function getOwnerSizes(token: string): Promise<SharedSize[]> {
  if (!UUID_PATTERN.test(token)) return [];
  // The panel is a courtesy: whatever goes wrong, the boxes must work as they did.
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.schema("lists").rpc("owner_sizes", { p_token: token });
    if (error) {
      logEvent("lists.owner_sizes_failed", { code: errorCode(error) });
      return [];
    }
    if (!Array.isArray(data)) return [];
    // The database is ours, but the boundary is checked: a stray entry must not reach the page.
    const kinds = new Set<string>(SIZE_KINDS.map((size) => size.kind));
    return data.flatMap((entry: unknown) => {
      const { kind, value } = (entry ?? {}) as { kind?: unknown; value?: unknown };
      return typeof kind === "string" && kinds.has(kind) && typeof value === "string"
        ? [{ kind: kind as SizeKind, value }]
        : [];
    });
  } catch (error) {
    unstable_rethrow(error);
    // The code alone: a thrown error's message can carry the token.
    logEvent("lists.owner_sizes_failed", { code: errorCode(error) });
    return [];
  }
}

function errorCode(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : null;
}

/**
 * What a link preview may say about a list: the owner's name and a gift
 * count. Null for an unknown or malformed token. Callable by anyone.
 */
export async function getSharePreview(
  token: string,
): Promise<{ ownerName: string | null; itemCount: number } | null> {
  if (!UUID_PATTERN.test(token)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.schema("lists").rpc("share_preview", { p_token: token });
  if (error) {
    logEvent("share_preview_failed", { code: typeof error.code === "string" ? error.code : null });
    return null;
  }
  if (!data) return null;
  const preview = data as { owner_name: string | null; item_count: number };
  return { ownerName: preview.owner_name ?? null, itemCount: preview.item_count };
}
