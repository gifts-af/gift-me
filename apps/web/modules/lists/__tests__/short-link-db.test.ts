// Expanding a pasted Amazon short link through the real server action and the
// real local database (E5, T67): sign-in, the on/off switch and a missing
// setting row are checked here, with Amazon faked (we don't own it). Skipped
// when the local stack isn't running.
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { localStack } from "../../../test/local-db";

vi.mock("server-only", () => ({}));
let current: SupabaseClient | null = null;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => current }));

const { expandShortLink } = await import("../actions/short-link");

const stack = await localStack({ api: true });
const dbUp = stack !== null;

const FULL = "https://www.amazon.com/dp/B0FLDP8Y5W?psc=1";

describe.skipIf(!dbUp)("expanding Amazon short links on local Supabase", () => {
  const s = stack?.supabase;
  const admin = s
    ? createClient(s.url, s.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } })
    : null;
  const users: string[] = [];
  const realFetch = globalThis.fetch;
  let amazonCalls = 0;
  let events: Record<string, unknown>[] = [];

  async function signedInClient(): Promise<SupabaseClient> {
    const email = `short-link-${randomUUID()}@example.test`;
    const password = "local-only-password";
    const { data, error } = await admin!.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw error;
    users.push(data.user.id);
    const db = createClient(s!.url, s!.publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const signIn = await db.auth.signInWithPassword({ email, password });
    if (signIn.error) throw signIn.error;
    return db;
  }

  async function setting(key: string) {
    const { data, error } = await admin!.schema("concierge").from("app_settings").select("*").eq("key", key).single();
    if (error) throw error;
    return data as Record<string, unknown>;
  }

  beforeEach(() => {
    amazonCalls = 0;
    events = [];
    vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      if (typeof line === "string" && line.startsWith("{")) events.push(JSON.parse(line));
    });
    // Only Amazon's short-link hosts are faked: Supabase's API goes through.
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!/^https:\/\/(a\.co|amzn\.to)\//.test(url)) return realFetch(input, init);
      amazonCalls++;
      return new Response(null, { status: 301, headers: { location: FULL } });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    for (const id of users) await admin!.auth.admin.deleteUser(id);
  });

  it("AC-8: refuses a signed-out caller without asking Amazon", async () => {
    current = createClient(s!.url, s!.publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
    expect(await expandShortLink("https://a.co/d/x")).toEqual({ ok: false, reason: "signed_out" });
    expect(amazonCalls).toBe(0);
  });

  it("AC-1: expands a signed-in person's a.co link to its amazon.com address", async () => {
    current = await signedInClient();
    expect(await expandShortLink("https://a.co/d/04EK2Bw1")).toEqual({ ok: true, url: FULL });
    expect(amazonCalls).toBe(1);
    const event = events.find((e) => e.event === "lists.short_link_expanded");
    expect(event).toMatchObject({ outcome: "ok", user_id: users.at(-1) });
  });

  it("AC-4: refuses another host, or a non-string, without asking anyone", async () => {
    current = await signedInClient();
    expect(await expandShortLink("https://evil.com/d/x")).toEqual({ ok: false, reason: "bad_url" });
    expect(await expandShortLink({ url: "https://a.co/d/x" })).toEqual({ ok: false, reason: "bad_url" });
    expect(amazonCalls).toBe(0);
  });

  it("AC-5: with the switch off, makes no request", async () => {
    current = await signedInClient();
    const before = await setting("amazon_short_link_enabled");
    await admin!.schema("concierge").from("app_settings").update({ value: "0" }).eq("key", "amazon_short_link_enabled");
    try {
      expect(await expandShortLink("https://a.co/d/x")).toEqual({ ok: false, reason: "off" });
      expect(amazonCalls).toBe(0);
    } finally {
      await admin!.schema("concierge").from("app_settings").update({ value: before.value }).eq("key", "amazon_short_link_enabled");
    }
  });

  it("AC-6: a settings read that fails for another reason is logged as settings_error", async () => {
    current = await signedInClient();
    const broken = Object.create(current) as SupabaseClient;
    broken.schema = (() => ({ rpc: async () => ({ data: null, error: { message: "connection refused" } }) })) as never;
    current = broken;
    expect(await expandShortLink("https://a.co/d/x")).toEqual({ ok: false, reason: "settings_error" });
    expect(amazonCalls).toBe(0);
    expect(events.find((e) => e.event === "lists.short_link_expanded")).toMatchObject({ outcome: "settings_error" });
  });

  it("AC-5, AC-6: a missing setting row (code deployed before its migration) makes no request and logs settings_missing", async () => {
    current = await signedInClient();
    const row = await setting("amazon_short_link_timeout_ms");
    await admin!.schema("concierge").from("app_settings").delete().eq("key", "amazon_short_link_timeout_ms");
    try {
      expect(await expandShortLink("https://a.co/d/x")).toEqual({ ok: false, reason: "settings_missing" });
      expect(amazonCalls).toBe(0);
      expect(events.find((e) => e.event === "lists.short_link_expanded")).toMatchObject({ outcome: "settings_missing" });
    } finally {
      await admin!.schema("concierge").from("app_settings").insert(row);
    }
  });
});
