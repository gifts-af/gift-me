import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SHORTCUT_HOW_TO_PATH, ShortcutHowTo } from "../shortcut-how-to";

const URL = "https://www.icloud.com/shortcuts/abc123";

describe("the iPhone shortcut how-to page", () => {
  it("lives at /iphone-shortcut", () => {
    expect(SHORTCUT_HOW_TO_PATH).toBe("/iphone-shortcut");
  });

  it("leads with the title, the why and Get the shortcut, which opens the iCloud link", () => {
    render(<ShortcutHowTo url={URL} signedIn />);
    expect(screen.getByRole("heading", { level: 1, name: "Save gifts from any app" })).toBeInTheDocument();
    expect(screen.getByText(/goes straight onto My list/)).toBeInTheDocument();
    const gets = screen.getAllByRole("link", { name: "Get the shortcut" });
    // Under the title, and again after the steps.
    expect(gets).toHaveLength(2);
    for (const get of gets) {
      expect(get).toHaveAttribute("href", URL);
      expect(get.className).toContain("whitespace-nowrap");
    }
  });

  it("has three steps in order, each with a drawn picture", () => {
    render(<ShortcutHowTo url={URL} signedIn />);
    const steps = within(screen.getByRole("list", { name: "Steps" })).getAllByRole("listitem");
    expect(steps.map((s) => within(s).getByRole("heading", { level: 2 }).textContent)).toEqual([
      "Add it to your iPhone",
      "Share a product to GiftsAF",
      "Stay signed in to GiftsAF in Safari",
    ]);
    expect(steps[0]).toHaveTextContent("Tap Get the shortcut, then Add Shortcut in the Shortcuts app.");
    expect(steps[1]).toHaveTextContent("Share → View More → Save to GiftsAF");
    expect(steps[1]).toHaveTextContent(/Tip:.*Edit Actions/);
    expect(steps[2]).toHaveTextContent(/signed out there, gifts land on a guest list/);
    for (const step of steps) expect(within(step).getByRole("img")).toHaveAccessibleName(/^Drawing:/);
  });

  it("signed in: says you're set, and links back to My list", () => {
    render(<ShortcutHowTo url={URL} signedIn />);
    expect(screen.getByText("You’re signed in here, so you’re set.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Sign in" })).not.toBeInTheDocument();
    for (const back of screen.getAllByRole("link", { name: /Back to My list/ })) expect(back).toHaveAttribute("href", "/lists");
    expect(screen.getByRole("img", { name: /My list/ })).toBeInTheDocument();
  });

  it("signed out: offers Sign in and Create a list, each coming back here", () => {
    render(<ShortcutHowTo url={URL} signedIn={false} />);
    expect(screen.queryByText(/so you’re set/)).not.toBeInTheDocument();
    expect(screen.getByText(/You’re not signed in on this browser/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth/login?next=%2Fiphone-shortcut");
    expect(screen.getByRole("link", { name: "Create a list" })).toHaveAttribute("href", "/auth/sign-up?next=%2Fiphone-shortcut");
    expect(screen.getByRole("img", { name: /guest list/ })).toBeInTheDocument();
  });

  it("gives a guest the way back to My list too", () => {
    render(<ShortcutHowTo url={URL} signedIn={false} />);
    const backs = screen.getAllByRole("link", { name: /Back to My list/ });
    expect(backs.length).toBeGreaterThan(0);
    for (const back of backs) expect(back).toHaveAttribute("href", "/lists");
  });

  describe("opened from the Home Screen app", () => {
    // The Shortcut opens Safari, whose sign-in is separate from the Home Screen app's.
    const inHomeScreenApp = () => {
      window.matchMedia = vi.fn((query: string) => ({
        matches: query === "(display-mode: standalone)",
        media: query,
      })) as unknown as typeof window.matchMedia;
    };
    afterEach(() => Reflect.deleteProperty(window, "matchMedia"));

    it.each([true, false])("asks for a sign-in in Safari instead of saying you're set (signed in: %s)", (signedIn) => {
      inHomeScreenApp();
      render(<ShortcutHowTo url={URL} signedIn={signedIn} />);
      expect(screen.queryByText(/so you’re set/)).not.toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Sign in" })).not.toBeInTheDocument();
      expect(screen.getByText(/The shortcut opens Safari.*sign in to giftsaf\.com there too/)).toBeInTheDocument();
    });
  });
});
