import { describe, expect, it } from "vitest";
import { addressReturnPath, safeNext } from "@/lib/safe-next";

describe("safeNext", () => {
  it.each(["/settings", "/share/abc?as=guest", "/"])("keeps the same-site path %s", (path) => {
    expect(safeNext(path)).toBe(path);
  });

  it.each(["//evil.com", "https://evil.com", "/\\evil.com", "settings", "", null, undefined])(
    "falls back to / for %s",
    (value) => expect(safeNext(value)).toBe("/"),
  );

  // Browsers drop tabs and newlines from URLs, so "/\t/evil.com" loads
  // as "//evil.com". The check has to judge the URL the browser will load.
  it.each(["/\t/evil.com", "/\n/evil.com", "/\r\\evil.com", "/\t\\evil.com", " //evil.com", "/.//evil.com", "/..//evil.com", "/a/..//evil.com"])(
    "falls back to / for %j",
    (value) => expect(safeNext(value)).toBe("/"),
  );

  it("keeps a full URL on the same site as its path", () => {
    expect(safeNext("https://app.test/lists?x=1#top", "https://app.test")).toBe("/lists?x=1#top");
  });

  it("refuses a full URL on another site even with an origin", () => {
    expect(safeNext("https://evil.com/lists", "https://app.test")).toBe("/");
  });
});

describe("GET /auth/confirm", () => {
  it("never sends a confirmed user off the site", async () => {
    const { vi } = await import("vitest");
    vi.doMock("@/lib/supabase/server", () => ({
      createClient: async () => ({ auth: { verifyOtp: async () => ({ error: null }) } }),
    }));
    const redirect = vi.fn(() => {
      throw new Error("NEXT_REDIRECT");
    });
    vi.doMock("next/navigation", () => ({ redirect }));
    const { GET } = await import("@/app/auth/confirm/route");
    const { NextRequest } = await import("next/server");
    await expect(
      GET(new NextRequest("https://app.test/auth/confirm?token_hash=t&type=email&next=%2F%2Fevil.com")),
    ).rejects.toThrow("NEXT_REDIRECT");
    expect(redirect).toHaveBeenCalledWith("/");
  });

  it("follows a full same-site link, as email templates using RedirectTo send", async () => {
    const { vi } = await import("vitest");
    vi.resetModules();
    vi.doMock("@/lib/supabase/server", () => ({
      createClient: async () => ({ auth: { verifyOtp: async () => ({ error: null }) } }),
    }));
    const redirect = vi.fn(() => {
      throw new Error("NEXT_REDIRECT");
    });
    vi.doMock("next/navigation", () => ({ redirect }));
    const { GET } = await import("@/app/auth/confirm/route");
    const { NextRequest } = await import("next/server");
    await expect(
      GET(
        new NextRequest(
          "https://app.test/auth/confirm?token_hash=t&type=email&next=" + encodeURIComponent("https://app.test/lists"),
        ),
      ),
    ).rejects.toThrow("NEXT_REDIRECT");
    expect(redirect).toHaveBeenCalledWith("/lists");
  });
});

describe("addressReturnPath", () => {
  it("keeps a gift's page", () => {
    expect(addressReturnPath("/rounds/r1/buy?ideas=a,b")).toBe("/rounds/r1/buy?ideas=a,b");
  });

  // Buying from a list sends the buyer to add an address, then back to the list.
  it.each(["/share/0b6f3a52-1c2d-4e5f-8a9b-0c1d2e3f4a5b", "/share/0B6F3A52-1C2D-4E5F-8A9B-0C1D2E3F4A5B#gift-x"])("keeps a shared list %s", (path) => {
    expect(addressReturnPath(path)).toBe(path);
  });

  // Buying from a person's Gift ideas or Saved gifts comes back there too.
  it.each([
    "/people/0b6f3a52-1c2d-4e5f-8a9b-0c1d2e3f4a5b/ideas",
    "/people/0b6f3a52-1c2d-4e5f-8a9b-0c1d2e3f4a5b/saved-gifts",
    "/people/0B6F3A52-1C2D-4E5F-8A9B-0C1D2E3F4A5B/ideas?x=1",
  ])("keeps a person's buying page %s", (path) => {
    expect(addressReturnPath(path)).toBe(path);
  });

  it.each([
    "/settings",
    "/people/x/ideas",
    "/people/0b6f3a52-1c2d-4e5f-8a9b-0c1d2e3f4a5b",
    "/people/0b6f3a52-1c2d-4e5f-8a9b-0c1d2e3f4a5b/know",
    "/people/0b6f3a52-1c2d-4e5f-8a9b-0c1d2e3f4a5b/ideas/x",
    "/people/0b6f3a52-1c2d-4e5f-8a9b-0c1d2e3f4a5b/../../evil/ideas",
    "//evil/people/0b6f3a52-1c2d-4e5f-8a9b-0c1d2e3f4a5b/ideas",
    "//evil.com/rounds/x",
    "https://evil.com/rounds/x",
    "/\\evil.com",
    "/share/0b6f3a52-1c2d-4e5f-8a9b-0c1d2e3f4a5b\\..\\x",
    "/share/0b6f3a52-1c2d-4e5f-8a9b-0c1d2e3f4a5b/../../evil",
    "/rounds/../settings",
    "/rounds/%2e%2e/x",
    "/share/../x",
    "/share/%2e%2e/x",
    "/share/abc_D-1",
    "/share/0b6f3a52-1c2d-4e5f-8a9b-0c1d2e3f4a5b/sizes",
    "//evil",
    "https://evil",
    "",
    null,
    undefined,
  ])("refuses %j", (value) => {
    expect(addressReturnPath(value)).toBeUndefined();
  });
});
