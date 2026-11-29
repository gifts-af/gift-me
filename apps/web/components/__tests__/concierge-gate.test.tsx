import { cleanup, render, screen } from "@testing-library/react";
import { isHangingPromiseRejectionError, makeUntrackedHangingPromise } from "next/dist/server/dynamic-rendering-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The gate runs the real access check; only the database client is faked here.
// open-signup.spec.ts runs it against the real database.
const createClient = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient }));
vi.mock("server-only", () => ({}));

import { ConciergeGate } from "../concierge-gate";

type Reply = { data: { concierge_access: boolean; access_requested_at: string | null } | null; error: { message: string } | null };

function client(userId: string | null, reply: Reply, claimsError: { message: string } | null = null) {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => reply };
  createClient.mockResolvedValue({
    auth: { getClaims: async () => ({ data: userId && !claimsError ? { claims: { sub: userId } } : null, error: claimsError }) },
    schema: () => ({ from: () => query }),
  });
}
const row = (access: boolean, requestedAt: string | null = null): Reply => ({
  data: { concierge_access: access, access_requested_at: requestedAt },
  error: null,
});

const child = vi.fn(() => <p>Page content</p>);
const Child = () => child();
async function show() {
  render(await ConciergeGate({ children: <Child /> }));
}

beforeEach(() => {
  child.mockClear();
  createClient.mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.mocked(console.log).mockRestore();
});

describe("ConciergeGate", () => {
  it("shows the page to someone with access", async () => {
    client("u1", row(true));
    await show();
    expect(screen.getByText("Page content")).toBeInTheDocument();
    expect(screen.queryByText(/isn't taking new people/)).toBeNull();
  });

  it.each<[string, Reply]>([
    ["access off", row(false)],
    ["no account row", { data: null, error: null }],
    ["an old request", row(false, "2026-11-25T12:00:00Z")],
  ])("shows the closed card, with no button, and never runs the page, with %s (AC-19)", async (_, reply) => {
    client("u1", reply);
    await show();
    expect(screen.getByText("The concierge isn't taking new people right now")).toBeInTheDocument();
    expect(screen.getByText("Your people and lists are free as always.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/request/i)).toBeNull();
    expect(child).not.toHaveBeenCalled();
  });

  it("shows a retry line when the check fails: not the page, not the pitch (AC-13)", async () => {
    client("u1", { data: null, error: { message: "secret detail" } });
    await show();
    expect(screen.getByText("We couldn't load this. Refresh to try again.")).toBeInTheDocument();
    expect(child).not.toHaveBeenCalled();
    expect(screen.queryByText(/isn't taking new people/)).toBeNull();
    expect(screen.queryByText(/isn't taking new people/)).toBeNull();
    expect(console.log).toHaveBeenCalledOnce();
    const logged = String(vi.mocked(console.log).mock.calls[0][0]);
    expect(JSON.parse(logged)).toMatchObject({ event: "concierge_access.check_failed", user_id: "u1" });
    expect(logged).not.toContain("secret detail");
  });

  it("shows the retry line, not a redirect, when the sign-in check itself fails (AC-13)", async () => {
    client(null, row(true), { message: "auth service down" });
    await show();
    expect(screen.getByText("We couldn't load this. Refresh to try again.")).toBeInTheDocument();
    expect(child).not.toHaveBeenCalled();
    expect(screen.queryByText(/isn't taking new people/)).toBeNull();
    const logged = String(vi.mocked(console.log).mock.calls[0][0]);
    expect(JSON.parse(logged)).toMatchObject({ event: "concierge_access.check_failed" });
    expect(logged).not.toContain("auth service down");
  });

  it("puts the way back above the pitch and the retry line, but not above the page", async () => {
    const back = <p>Back</p>;
    client("u1", row(false));
    expect(render(await ConciergeGate({ back, children: <Child /> })).container).toHaveTextContent(/^BackThe concierge isn't taking new people right now/);
    cleanup();
    client("u1", { data: null, error: { message: "down" } });
    expect(render(await ConciergeGate({ back, children: <Child /> })).container).toHaveTextContent(/^BackWe couldn't load this\./);
    cleanup();
    client("u1", row(true));
    render(await ConciergeGate({ back, children: <Child /> }));
    expect(screen.queryByText("Back")).toBeNull();
  });

  it("sends a visitor with no session (no data, no error) to sign in", async () => {
    client(null, row(true));
    await expect(ConciergeGate({ children: <Child /> })).rejects.toMatchObject({
      digest: expect.stringContaining("/auth/login"),
    });
    expect(child).not.toHaveBeenCalled();
  });

  it("passes Next's end-of-prerender rejection on and logs nothing", async () => {
    createClient.mockImplementation(() => makeUntrackedHangingPromise(AbortSignal.abort(), "/people/new", "`cookies()`"));
    const error = await ConciergeGate({ children: <Child /> }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(isHangingPromiseRejectionError(error)).toBe(true);
    expect(console.log).not.toHaveBeenCalled();
  });
});
