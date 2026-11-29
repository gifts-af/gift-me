import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@gifts-af/core";
import { getAccessState } from "../access";

// The access read goes through concierge.has_concierge_access, which works access out (the
// concierge open to everyone, the account's flag, or a saved card). card-db.test.ts runs it
// against the real database.

function db(answer: { data: unknown; error: { message: string } | null }) {
  const rpc = vi.fn(async () => answer);
  // A column read would say no: the answer must come from the function alone.
  const from = vi.fn(() => {
    const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { concierge_access: false }, error: null }) };
    return q;
  });
  return { client: { schema: () => ({ rpc, from }) } as unknown as SupabaseClient<Database>, rpc, from };
}

describe("getAccessState", () => {
  it("AC-2: is { access: true } when only the function says yes, asking about the signed-in user", async () => {
    const d = db({ data: true, error: null });
    expect(await getAccessState(d.client, "u1")).toEqual({ access: true });
    expect(d.rpc).toHaveBeenCalledWith("has_concierge_access", { p_user_id: "u1" });
    expect(d.from).not.toHaveBeenCalled();
  });

  it("is { access: false } when the function says no", async () => {
    expect(await getAccessState(db({ data: false, error: null }).client, "u1")).toEqual({ access: false });
  });

  it("throws when the check fails, so nobody is let in or turned away on a guess", async () => {
    await expect(getAccessState(db({ data: null, error: { message: "boom" } }).client, "u1")).rejects.toThrow();
  });
});
