// T125's settings on the real local database (E5): the idea run and the purchase path read
// idea_page_photo_timeout_ms and Walmart's shipping pair, and missing rows read as 0 (off), so
// code deployed before its migration behaves as before.
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@gifts-af/core";
import { LOCAL_DB, localStack } from "../../../test/local-db";

vi.mock("server-only", () => ({}));
const { createSupabaseIdeaStore } = await import("../ideas/store");
const { storeShipping } = await import("../purchase/store");

const stack = await localStack({ api: true });
const KEYS = ["idea_page_photo_timeout_ms", "walmart_free_shipping_from_cents", "walmart_shipping_estimate_cents"];

describe.skipIf(!stack)("page photo and Walmart shipping settings (real local database)", () => {
  let pg: Client;
  let db: ReturnType<typeof createClient<Database>>;
  let rows: { key: string; value: string; description: string }[];

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
    rows = (await pg.query("select key, value::text, description from concierge.app_settings where key = any($1)", [KEYS])).rows;
    db = createClient<Database>(stack!.supabase!.url, stack!.supabase!.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  });
  afterAll(async () => {
    for (const r of rows) {
      await pg.query(
        "insert into concierge.app_settings (key, value, description) values ($1, $2::jsonb, $3) on conflict (key) do update set value = excluded.value",
        [r.key, r.value, r.description],
      );
    }
    await pg.end();
  });

  it("ship with their defaults, and both paths read them", async () => {
    expect(Object.fromEntries(rows.map((r) => [r.key, r.value]))).toEqual({
      idea_page_photo_timeout_ms: "5000",
      walmart_free_shipping_from_cents: "3500",
      walmart_shipping_estimate_cents: "699",
    });
    expect(await createSupabaseIdeaStore(db).settings()).toMatchObject({
      pagePhotoTimeoutMs: 5000,
      walmartFreeShippingFromCents: 3500,
      walmartShippingCents: 699,
    });
    expect(await storeShipping({ db, now: new Date() })).toEqual({
      amazonFreeShippingFromCents: 3500,
      amazonShippingCents: 699,
      walmartFreeShippingFromCents: 3500,
      walmartShippingCents: 699,
    });
  });

  it("store_page_read_enabled 0 stops idea page reads too", async () => {
    const before = (await pg.query("select value::text from concierge.app_settings where key = 'store_page_read_enabled'")).rows[0].value;
    try {
      await pg.query("update concierge.app_settings set value = '0' where key = 'store_page_read_enabled'");
      expect((await createSupabaseIdeaStore(db).settings()).pagePhotoTimeoutMs).toBe(0);
    } finally {
      await pg.query("update concierge.app_settings set value = $1::jsonb where key = 'store_page_read_enabled'", [before]);
    }
  });

  it("missing rows read as 0: no page read and no Walmart estimate", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await pg.query("delete from concierge.app_settings where key = any($1)", [KEYS]);
      expect(await createSupabaseIdeaStore(db).settings()).toMatchObject({
        pagePhotoTimeoutMs: 0,
        walmartFreeShippingFromCents: 0,
        walmartShippingCents: 0,
      });
      expect(await storeShipping({ db, now: new Date() })).toMatchObject({ walmartFreeShippingFromCents: 0, walmartShippingCents: 0 });
    } finally {
      log.mockRestore();
    }
  });
});
