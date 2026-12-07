// The Walmart fallback's switch (T124) on the real local database (E5): the real IdeaStore reads
// idea_walmart_fallback_enabled, and a missing row reads as off, so code deployed before its
// migration still runs ideas as before.
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@gifts-af/core";
import { LOCAL_DB, localStack } from "../../../test/local-db";
import type { IdeaStore } from "../ideas/store";

vi.mock("server-only", () => ({}));
const { createSupabaseIdeaStore } = await import("../ideas/store");

const stack = await localStack({ api: true });
const KEY = "idea_walmart_fallback_enabled";

describe.skipIf(!stack)("the Walmart fallback setting (real local database)", () => {
  let pg: Client;
  let store: IdeaStore;
  let row: { value: string; description: string } | null;

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
    row = (await pg.query("select value::text, description from concierge.app_settings where key = $1", [KEY])).rows[0] ?? null;
    store = createSupabaseIdeaStore(
      createClient<Database>(stack!.supabase!.url, stack!.supabase!.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } }),
    );
  });
  afterAll(async () => {
    if (row !== null) {
      await pg.query(
        "insert into concierge.app_settings (key, value, description) values ($1, $2::jsonb, $3) on conflict (key) do update set value = excluded.value",
        [KEY, row.value, row.description],
      );
    }
    await pg.end();
  });

  it("ships on, and a run reads it", async () => {
    expect(row?.value).toBe("1");
    expect((await store.settings()).walmartFallback).toBe(true);
  });

  it("0 turns it off", async () => {
    await pg.query("update concierge.app_settings set value = '0' where key = $1", [KEY]);
    expect((await store.settings()).walmartFallback).toBe(false);
  });

  it("a missing row reads as off", async () => {
    await pg.query("delete from concierge.app_settings where key = $1", [KEY]);
    expect((await store.settings()).walmartFallback).toBe(false);
  });
});
