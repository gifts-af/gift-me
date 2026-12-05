import { startingOccasions } from "@gifts-af/core";
import { localSupabase } from "./local-supabase";
import { rest } from "./rounds";
import { session, type Credentials } from "./sign-in";

// Sets up data the way the app does, as the user, so a layout test can open the
// page it checks without stepping through forms that other tests cover (ALL-118).
async function rpc(user: Credentials, profile: "concierge" | "lists", name: string, args: object): Promise<unknown> {
  const { url, publishableKey } = localSupabase();
  const { access_token } = await session(user);
  const res = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: publishableKey,
      Authorization: `Bearer ${access_token}`,
      "Content-Type": "application/json",
      "Content-Profile": profile,
    },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`${name} failed: ${res.status} ${await res.text()}`);
  // A function that returns nothing answers 204 with no body.
  return res.status === 204 ? null : res.json();
}

/** Adds a mother, with the occasions the Add form starts her with. Returns her id. */
export async function addMother(user: Credentials, name: string): Promise<string> {
  return (await rpc(user, "concierge", "add_person", {
    p_name: name,
    p_relationship: "mother",
    p_kinds: startingOccasions("mother", { birthday: false, anniversary: false }),
  })) as string;
}

/** Saves a one-gift list, as adding a first gift on My list does; `note` is the owner's note on it. */
export async function saveOneGiftList(user: Credentials, { note = null }: { note?: string | null } = {}): Promise<void> {
  await rpc(user, "lists", "save_list_checked", {
    p_list_id: null,
    p_title: null,
    p_items: [{ id: null, name: "Wool socks", price_cents: 1200, image_url: null, product_url: null, asin: null, source: "manual", added_at: null, note }],
    p_expected: null,
  });
}

/** Saves a list with a sneaker gift that has a store link, and returns its share path. */
export async function saveSneakerList(user: Credentials): Promise<string> {
  await rpc(user, "lists", "save_list_checked", {
    p_list_id: null,
    p_title: null,
    p_items: [{ id: null, name: "Allbirds Wool Runners Sneakers", price_cents: 9500, image_url: null, product_url: "https://www.allbirds.com/products/mens-wool-runners", asin: null, source: "manual", added_at: null }],
    p_expected: null,
  });
  const { url, publishableKey } = localSupabase();
  const { access_token, user: me } = await session(user);
  const res = await fetch(`${url}/rest/v1/lists?select=share_token&owner_id=eq.${me.id}`, {
    headers: { apikey: publishableKey, Authorization: `Bearer ${access_token}`, "Accept-Profile": "lists" },
  });
  if (!res.ok) throw new Error(`Couldn't read the share token: ${res.status} ${await res.text()}`);
  const [list] = (await res.json()) as { share_token: string }[];
  return `/share/${list.share_token}`;
}

/** Saves a user's sizes, as the Sizes screen does; the shoe and favorite color are shared, the hat isn't. */
export async function saveSharedShoeAndColor(user: Credentials): Promise<void> {
  const { url, publishableKey } = localSupabase();
  const { access_token } = await session(user);
  const res = await fetch(`${url}/rest/v1/account_sizes`, {
    method: "POST",
    headers: { apikey: publishableKey, Authorization: `Bearer ${access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ shoe: "10.5", shoe_shared: true, color: "Green", color_shared: true, hat: "7 1/4" }),
  });
  if (!res.ok) throw new Error(`saving sizes failed: ${res.status} ${await res.text()}`);
}

/** Links the buyer's person to a list `owner` has just made, with one gift per photo (null: a gift without one). */
export async function linkListWithPhotos(owner: Credentials, buyer: Credentials, personId: string, photos: (string | null)[]): Promise<void> {
  await rpc(owner, "lists", "save_list_checked", {
    p_list_id: null,
    p_title: null,
    p_items: photos.map((image_url, i) => ({ id: null, name: `Gift ${i + 1}`, price_cents: 1200, image_url, product_url: null, asin: null, source: "manual", added_at: null })),
    p_expected: null,
  });
  const { url, publishableKey } = localSupabase();
  const { access_token, user } = await session(owner);
  const res = await fetch(`${url}/rest/v1/lists?select=share_token&owner_id=eq.${user.id}`, {
    headers: { apikey: publishableKey, Authorization: `Bearer ${access_token}`, "Accept-Profile": "lists" },
  });
  if (!res.ok) throw new Error(`Couldn't read the share token: ${res.status} ${await res.text()}`);
  const [list] = (await res.json()) as { share_token: string }[];
  await rpc(buyer, "lists", "link_unlinked_person", { p_token: list.share_token, p_person_id: personId });
}

/** Saves a gift for one of the user's people, as the Saved gifts form does (ALL-93). */
export async function addSavedGift(user: Credentials, personId: string, name: string): Promise<void> {
  const { url, publishableKey } = localSupabase();
  const { access_token } = await session(user);
  const res = await fetch(`${url}/rest/v1/saved_gifts`, {
    method: "POST",
    headers: {
      apikey: publishableKey,
      Authorization: `Bearer ${access_token}`,
      "Content-Type": "application/json",
      "Content-Profile": "concierge",
    },
    body: JSON.stringify({ person_id: personId, name, price_cents: 4900, product_url: "https://www.amazon.com/dp/B0TESTREEL" }),
  });
  if (!res.ok) throw new Error(`saving a gift failed: ${res.status} ${await res.text()}`);
}

/** Saves budgets as the Budget screen does: the base ("any") and occasions (ALL-120). */
export async function saveBudgets(user: Credentials, personId: string, amounts: Record<string, number | null>): Promise<void> {
  await rpc(user, "concierge", "save_budgets", { p_person_id: personId, p_amounts: amounts });
}

// The writes below are the service role's, as rounds.ts's are: an idea's figures and the
// address in Settings are saved by the idea run and the Settings form, which other specs cover.

/** The buyer's own address in Settings, as My address saves it, not shared for gifts. */
export async function saveMyAddress(userId: string, a: { first: string; last: string; street: string; city: string; state: string; zip: string }): Promise<void> {
  await rest("account_addresses", {
    method: "POST",
    profile: "public",
    body: {
      user_id: userId,
      recipient_first_name: a.first,
      recipient_last_name: a.last,
      address_line1: a.street,
      city: a.city,
      state: a.state,
      zip: a.zip,
      country: "US",
      address_checked_at: new Date().toISOString(),
      share_for_gifts: false,
    },
  });
}

/**
 * An idea's figures as an idea run saves them: price, no shipping, tax at `taxCents`, and Zinc's
 * order fee (`zincFeeCents`) in its total.
 */
export async function priceIdea(ideaId: string, o: { priceCents: number; taxCents: number; zincFeeCents: number }): Promise<void> {
  const goods = o.priceCents + o.taxCents;
  await rest(`gift_ideas?id=eq.${ideaId}`, {
    method: "PATCH",
    body: { price_cents: o.priceCents, est_shipping_cents: 0, est_tax_cents: o.taxCents, goods_cents: goods, est_total_cents: goods + o.zincFeeCents },
  });
}

/** One AI idea on a person's Gift ideas (no round), priced as `priceIdea` prices it. Its id. */
export async function addGiftIdea(
  buyerId: string,
  personId: string,
  o: { title: string; priceCents: number; taxCents: number; zincFeeCents: number },
): Promise<string> {
  const goods = o.priceCents + o.taxCents;
  const [idea] = await rest<{ id: string }[]>("gift_ideas", {
    method: "POST",
    body: {
      user_id: buyerId,
      person_id: personId,
      title: o.title,
      retailer: "amazon",
      retailer_product_id: "B0E2ETAX01",
      product_url: "https://www.amazon.com/dp/B0E2ETAX01",
      price_cents: o.priceCents,
      est_shipping_cents: 0,
      est_tax_cents: o.taxCents,
      goods_cents: goods,
      est_total_cents: goods + o.zincFeeCents,
      arrive_by: null,
      reason: "She's been asking for one.",
      over_budget: false,
      rank: 1,
      source: "generated",
    },
  });
  return idea.id;
}
