import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BirthdayHint } from "@/components/birthday-hint";
import type { MyBirthday } from "@/lib/account-birthday";

// Who gets the note under Share. What it looks like and when it
// shows is in gift-app.test.tsx; the browser journey covers the real thing.
const t = vi.hoisted(() => ({ birthday: { kind: "none" } as unknown, on: true, list: {} as unknown, sizes: { status: "unavailable" } as unknown, sizesOn: true, shortcut: null as string | null, ua: "", adminThrows: false }));
vi.mock("@/app/settings/address-actions", () => ({ saveMyAddressAction: vi.fn(), setSharingAction: vi.fn() }));
vi.mock("@/app/settings/actions", () => ({ saveDisplayName: vi.fn() }));
vi.mock("@/components/address/share-address-switch", () => ({ ShareAddressSwitch: () => null }));
vi.mock("@/components/app-shell/app-nav", () => ({ AppNav: () => null }));
vi.mock("@/components/app-shell/top-bar", () => ({ TopBar: () => null }));
vi.mock("@/components/theme-toggle", () => ({ ThemeToggle: () => null }));
vi.mock("@/lib/app-settings", () => ({ appSettingInt: vi.fn() }));
vi.mock("@/lib/account-address", () => ({ getSharing: async () => ({ kind: "none" }) }));
vi.mock("@/lib/account-birthday", () => ({ getMyBirthday: async () => t.birthday, birthdaySharingOn: async () => t.on }));
vi.mock("@/lib/account-sizes", () => ({ getMySizes: async () => t.sizes, sizesSharingOn: async () => t.sizesOn }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "user-agent": t.ua }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    if (t.adminThrows) throw new Error("SUPABASE_SECRET_KEY is not set");
    return {};
  },
}));
vi.mock("@/lib/iphone-shortcut", () => ({ iphoneShortcutUrl: async () => t.shortcut }));
vi.mock("@/app/settings/sizes-actions", () => ({ saveOneSizeAction: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: "u1" } } }) },
    from: () => ({ select: () => ({ maybeSingle: async () => ({ data: { display_name: "Sam" }, error: null }) }) }),
  }),
}));
vi.mock("@/modules/lists", () => ({ GiftApp: () => null, GiftAppSkeleton: () => null, getMyList: async () => t.list }));

const { default: ListsPage } = await import("../page");

type AppProps = { shortcut?: { url: string; onIos: boolean } | null; shareHint?: ReactNode; sizeAsk?: { missing: string[]; userId: string } | null };

async function appProps(): Promise<AppProps> {
  const stack: ReactNode[] = [ListsPage()];
  while (stack.length > 0) {
    const n = stack.pop();
    if (Array.isArray(n)) stack.push(...n);
    else if (isValidElement<{ children?: ReactNode }>(n)) {
      if (typeof n.type === "function" && n.type.name === "ListLoader") {
        const app = await (n.type as () => Promise<ReactElement<AppProps>>)();
        return app.props;
      }
      stack.push(n.props.children);
    }
  }
  throw new Error("No ListLoader in the page");
}

const hint = async () => (await appProps()).shareHint ?? null;

describe("My list's note under Share", () => {
  beforeEach(() => {
    t.birthday = { kind: "none" };
    t.on = true;
    t.list = {};
  });

  it("is there with no birthday saved", async () => {
    const node = await hint();
    expect(isValidElement(node) && node.type).toBe(BirthdayHint);
  });

  it.each<MyBirthday>([{ kind: "saved", month: 3, day: 14 }, { kind: "unavailable" }])("isn't there when it's %j", async (b) => {
    t.birthday = b;
    expect(await hint()).toBeNull();
  });

  it("isn't there when the feature is off, or for a guest", async () => {
    t.on = false;
    expect(await hint()).toBeNull();
    t.on = true;
    t.list = null;
    expect(await hint()).toBeNull();
  });
});

describe("which sizes adding a gift may ask for (ALL-184)", () => {
  const none = { top: null, pants: null, dress: null, bra: null, shoe: null, ring: null, hat: null, color: null };
  beforeEach(() => {
    t.list = {};
    t.sizesOn = true;
    t.sizes = { status: "loaded", items: { ...none, shoe: { value: "9", shared: false }, color: { value: "Red", shared: true } } };
  });

  it("is every size not saved yet, never favorite color, for the signed-in user", async () => {
    expect((await appProps()).sizeAsk).toMatchObject({ missing: ["top", "pants", "dress", "bra", "ring", "hat"], userId: "u1" });
    t.sizes = { status: "loaded", items: none };
    expect((await appProps()).sizeAsk?.missing).toEqual(["top", "pants", "dress", "bra", "shoe", "ring", "hat"]);
  });

  it("is none when sizes are switched off or couldn't be read", async () => {
    t.sizesOn = false;
    expect((await appProps()).sizeAsk).toBeNull();
    t.sizesOn = true;
    t.sizes = { status: "unavailable" };
    expect((await appProps()).sizeAsk).toBeNull();
  });
});

describe("My list's iPhone Shortcut link", () => {
  const LINK = "https://www.icloud.com/shortcuts/abc";
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1";
  beforeEach(() => {
    t.list = {};
    t.shortcut = null;
    t.ua = "";
  });

  it("gets the link from the setting, and none while it's empty", async () => {
    expect((await appProps()).shortcut).toBeNull();
    t.shortcut = LINK;
    expect((await appProps()).shortcut).toEqual({ url: LINK, onIos: false });
  });

  it("tells the list when the visitor's browser says iPhone, so the link is drawn at once", async () => {
    t.shortcut = LINK;
    t.ua = IPHONE;
    expect((await appProps()).shortcut).toEqual({ url: LINK, onIos: true });
  });

  it("is left out, and the list still shows, when the settings can't be read", async () => {
    t.shortcut = LINK;
    t.adminThrows = true;
    vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect((await appProps()).shortcut).toBeNull();
    } finally {
      t.adminThrows = false;
      vi.restoreAllMocks();
    }
  });

  it("goes to a guest's list too", async () => {
    t.list = null;
    t.shortcut = LINK;
    expect((await appProps()).shortcut).toEqual({ url: LINK, onIos: false });
  });
});
