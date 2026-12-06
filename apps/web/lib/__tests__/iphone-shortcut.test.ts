import { describe, expect, it, vi } from "vitest";

// Next's guard that keeps this module out of browser code; not something of ours.
vi.mock("server-only", () => ({}));
const { iphoneShortcutUrl, shortcutLink } = await import("@/lib/iphone-shortcut");

describe("shortcutLink", () => {
  it.each([
    ["https://www.icloud.com/shortcuts/abc123", "https://www.icloud.com/shortcuts/abc123"],
    ["  https://www.icloud.com/shortcuts/abc123 ", "https://www.icloud.com/shortcuts/abc123"],
    ["", null],
    ["   ", null],
    [null, null],
    [42, null],
    ["not a link", null],
    ["http://www.icloud.com/shortcuts/abc123", null],
    ["javascript:alert(1)", null],
    ["https://evil.example/shortcuts/abc", null],
    ["https://www.icloud.com/photos/abc", null],
  ])("reads %j as %j", (value, expected) => {
    expect(shortcutLink(value)).toBe(expected);
  });
});

function fakeDb(row: { value: unknown } | null, error: { code: string } | null = null) {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: row, error }) };
  return { schema: () => ({ from: () => query }) } as unknown as Parameters<typeof iphoneShortcutUrl>[0];
}

describe("iphoneShortcutUrl", () => {
  it("gives the link when set, and null while it's empty", async () => {
    expect(await iphoneShortcutUrl(fakeDb({ value: "https://www.icloud.com/shortcuts/abc" }))).toBe(
      "https://www.icloud.com/shortcuts/abc",
    );
    expect(await iphoneShortcutUrl(fakeDb({ value: "" }))).toBeNull();
  });

  it("hides the link and logs when the setting is missing or unreadable", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await iphoneShortcutUrl(fakeDb(null))).toBeNull();
    expect(await iphoneShortcutUrl(fakeDb(null, { code: "42501" }))).toBeNull();
    expect(log.mock.calls.map((c) => JSON.parse(String(c[0])).event)).toEqual([
      "iphone_shortcut.unreadable",
      "iphone_shortcut.unreadable",
    ]);
    log.mockRestore();
  });
});
