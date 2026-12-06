// A list gift's kept quote (T123) on the real local database (E5): the real IdeaStore reads and
// writes concierge.list_quotes, the window is the row's fetched_at, a row of the wrong shape counts
// as none (E4), and the daily tick's prune_limit_rows deletes quotes past list_quote_reuse_hours.
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@gifts-af/core";
import { LOCAL_DB, localStack } from "../../../test/local-db";
import type { CachedListQuote, IdeaStore } from "../ideas/store";

vi.mock("server-only", () => ({}));
const { createSupabaseIdeaStore } = await import("../ideas/store");

const stack = await localStack({ api: true });
const HOUR = 3_600_000;

const offer: CachedListQuote = {
  kind: "offer",
  offer: {
    offerId: "offer-1",
    priceCents: 2000,
    shippingCents: 500,
    available: true,
    condition: "New",
    buyBox: true,
    firstParty: true,
    sellerName: "Amazon",
    handlingDaysMax: 1,
    deliveryDaysMin: 2,
    deliveryDaysMax: 4,
  },
  productId: "B0TEST0001",
  imageUrl: null,
  deliveryKnown: true,
  shippingKnown: true,
};

describe.skipIf(!stack)("kept list gift quotes (real local database)", () => {
  let pg: Client;
  let store: IdeaStore;
  const keys: string[] = [];
  let was: string | null;
  const key = () => {
    const k = randomBytes(32).toString("hex");
    keys.push(k);
    return k;
  };
  const one = async (k: string, since: Date) => (await store.listQuotes([k], since)).get(k) ?? null;
  const fetchedAt = async (k: string) =>
    (await pg.query("select fetched_at from concierge.list_quotes where key = $1", [k])).rows[0]?.fetched_at as Date | undefined;

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
    was = (await pg.query("select value::text from concierge.app_settings where key = 'list_quote_reuse_hours'")).rows[0]?.value ?? null;
    store = createSupabaseIdeaStore(
      createClient<Database>(stack!.supabase!.url, stack!.supabase!.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } }),
    );
  });
  afterAll(async () => {
    if (was !== null) await pg.query("update concierge.app_settings set value = $1::jsonb where key = 'list_quote_reuse_hours'", [was]);
    await pg.query("delete from concierge.list_quotes where key = any($1)", [keys]);
    await pg.end();
  });

  it("ships at 24 hours, and a run reads it", async () => {
    expect(was).toBe("24");
    expect((await store.settings()).listQuoteReuseHours).toBe(24);
  });

  it("a missing setting reads as reuse off, so code deployed before its migration still runs", async () => {
    const row = (await pg.query("select value::text, description from concierge.app_settings where key = 'list_quote_reuse_hours'")).rows[0];
    await pg.query("delete from concierge.app_settings where key = 'list_quote_reuse_hours'");
    try {
      expect((await store.settings()).listQuoteReuseHours).toBe(0);
    } finally {
      await pg.query("insert into concierge.app_settings (key, value, description) values ('list_quote_reuse_hours', $1::jsonb, $2)", [row.value, row.description]);
    }
  });

  it("a quote looked up within the window comes back; one looked up before it doesn't", async () => {
    const k = key();
    const now = Date.now();
    await store.saveListQuote(k, offer, new Date(now - 2 * HOUR));
    expect(await one(k, new Date(now - 24 * HOUR))).toEqual(offer);
    expect(await one(k, new Date(now - HOUR))).toBeNull();
    expect(await one(key(), new Date(0))).toBeNull();
  });

  it("one read gives every kept quote of a list, leaving out old ones", async () => {
    const [a, b, old] = [key(), key(), key()];
    const now = Date.now();
    await store.saveListQuote(a, offer, new Date(now - HOUR));
    await store.saveListQuote(b, { kind: "listed" }, new Date(now - HOUR));
    await store.saveListQuote(old, offer, new Date(now - 30 * HOUR));
    const got = await store.listQuotes([a, b, old, key()], new Date(now - 24 * HOUR));
    expect(got).toEqual(new Map<string, CachedListQuote>([[a, offer], [b, { kind: "listed" }]]));
  });

  it("a new lookup replaces the old one and its time", async () => {
    const k = key();
    const now = Date.now();
    await store.saveListQuote(k, offer, new Date(now - 30 * HOUR));
    await store.saveListQuote(k, { kind: "no_offer", retailer: "amazon" }, new Date(now));
    expect(await one(k, new Date(now - HOUR))).toEqual({ kind: "no_offer", retailer: "amazon" });
  });

  it("the photo a run fetched is added without moving when the quote was looked up", async () => {
    const k = key();
    const at = new Date(Date.now() - 5 * HOUR);
    await store.saveListQuote(k, offer, at);
    await store.setListQuotePhoto(k, "https://img.test/B0TEST0001.jpg");
    expect(await one(k, new Date(0))).toEqual({ ...offer, imageUrl: "https://img.test/B0TEST0001.jpg" });
    expect((await fetchedAt(k))?.getTime()).toBe(at.getTime());
  });

  it("a row of the wrong shape counts as none", async () => {
    const k = key();
    await pg.query("insert into concierge.list_quotes (key, quote) values ($1, $2)", [k, JSON.stringify({ kind: "offer", offer: { priceCents: -5 } })]);
    expect(await one(k, new Date(0))).toBeNull();
    await pg.query("update concierge.list_quotes set quote = $2 where key = $1", [k, JSON.stringify({ ...offer, imageUrl: "http://plain.test/x.jpg" })]);
    expect(await one(k, new Date(0))).toBeNull();
  });

  it("the key must be a SHA-256 in hex: no link or handle can be kept as one", async () => {
    await expect(pg.query("insert into concierge.list_quotes (key, quote) values ('https://shop.test/products/x', '{}')")).rejects.toThrow(/check/);
  });

  it("the daily prune deletes quotes past list_quote_reuse_hours, and every quote at 0", async () => {
    const fresh = key();
    const old = key();
    const now = Date.now();
    await store.saveListQuote(fresh, offer, new Date(now - HOUR));
    await store.saveListQuote(old, offer, new Date(now - 25 * HOUR));
    await pg.query("update concierge.app_settings set value = '24' where key = 'list_quote_reuse_hours'");
    await pg.query("select concierge.prune_limit_rows()");
    expect(await fetchedAt(fresh)).toBeDefined();
    expect(await fetchedAt(old)).toBeUndefined();

    await pg.query("update concierge.app_settings set value = '0' where key = 'list_quote_reuse_hours'");
    await pg.query("select concierge.prune_limit_rows()");
    expect(await fetchedAt(fresh)).toBeUndefined();
  });
});
