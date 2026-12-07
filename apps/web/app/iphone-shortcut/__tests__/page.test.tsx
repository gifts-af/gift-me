import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Whether the how-to page exists, and who it's drawn for. What it shows is in
// shortcut-how-to.test.tsx; the browser journey covers the real setting.
const t = vi.hoisted(() => ({ url: null as string | null, sub: null as string | null, throws: false }));
const notFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("NOT_FOUND");
  }),
);
vi.mock("next/navigation", () => ({ notFound, unstable_rethrow: vi.fn() }));
vi.mock("@/components/app-shell/app-nav", () => ({ AppNav: () => null }));
vi.mock("@/components/app-shell/top-bar", () => ({ TopBar: () => null }));
vi.mock("@/components/theme-toggle", () => ({ ThemeToggle: () => null }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    if (t.throws) throw new Error("SUPABASE_SECRET_KEY is not set");
    return {};
  },
}));
vi.mock("@/lib/iphone-shortcut", () => ({ iphoneShortcutUrl: async () => t.url }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getClaims: async () => ({ data: t.sub ? { claims: { sub: t.sub } } : null }) } }),
}));
vi.mock("@/modules/lists", () => ({ SHORTCUT_HOW_TO_PATH: "/iphone-shortcut", ShortcutHowTo: () => null }));

const { default: Page } = await import("../page");

type HowToProps = { url: string; signedIn: boolean };

async function howTo(): Promise<HowToProps> {
  const stack: ReactNode[] = [Page()];
  while (stack.length > 0) {
    const n = stack.pop();
    if (Array.isArray(n)) stack.push(...n);
    else if (isValidElement<{ children?: ReactNode }>(n)) {
      if (typeof n.type === "function" && n.type.name === "HowTo") {
        return ((await (n.type as () => Promise<ReactElement<HowToProps>>)()) as ReactElement<HowToProps>).props;
      }
      stack.push(n.props.children);
    }
  }
  throw new Error("No HowTo in the page");
}

describe("the iPhone shortcut how-to page", () => {
  beforeEach(() => {
    t.url = "https://www.icloud.com/shortcuts/abc";
    t.sub = null;
    t.throws = false;
    notFound.mockClear();
  });

  it("is not found while the setting has no Shortcut link", async () => {
    t.url = null;
    await expect(howTo()).rejects.toThrow("NOT_FOUND");
  });

  it("is not found when the setting can't be read", async () => {
    t.throws = true;
    await expect(howTo()).rejects.toThrow("NOT_FOUND");
  });

  it("shows the link to a guest, drawn signed out", async () => {
    expect(await howTo()).toEqual({ url: "https://www.icloud.com/shortcuts/abc", signedIn: false });
  });

  it("draws it signed in for an account", async () => {
    t.sub = "u1";
    expect(await howTo()).toEqual({ url: "https://www.icloud.com/shortcuts/abc", signedIn: true });
  });
});
