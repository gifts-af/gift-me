import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/iphone-shortcut", () => ({ iphoneShortcutUrl: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
const { shortcutPageGone } = await import("@/lib/supabase/proxy");

// The how-to page answers a real 404 while there's no Shortcut to offer. The page
// streams, so its own notFound() can't change the status; the proxy decides first.
describe("shortcutPageGone", () => {
  const link = (value: string | null) => async () => value;

  it("is gone while the setting has no Shortcut link", async () => {
    expect(await shortcutPageGone("/iphone-shortcut", link(null))).toBe(true);
  });

  it("is gone when the setting can't be read", async () => {
    expect(
      await shortcutPageGone("/iphone-shortcut", async () => {
        throw new Error("SUPABASE_SECRET_KEY is not set");
      }),
    ).toBe(true);
  });

  it("is there while the setting holds a link", async () => {
    expect(await shortcutPageGone("/iphone-shortcut", link("https://www.icloud.com/shortcuts/abc"))).toBe(false);
  });

  it("never reads the setting for any other page", async () => {
    const read = vi.fn(link(null));
    expect(await shortcutPageGone("/lists", read)).toBe(false);
    expect(await shortcutPageGone("/iphone-shortcut/x", read)).toBe(false);
    expect(read).not.toHaveBeenCalled();
  });
});
