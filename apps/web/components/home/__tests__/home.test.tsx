import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const conciergeOpenNow = vi.hoisted(() => vi.fn());
vi.mock("@/lib/concierge-open", () => ({ conciergeOpenNow }));
const feeExampleNow = vi.hoisted(() => vi.fn());
vi.mock("@/lib/fee-example", () => ({ COST_SCREEN: { goodsCents: 1064, feeCents: 269 }, feeExampleNow }));

import WelcomePage, { metadata } from "@/app/welcome/page";
import { APP_NAME } from "@/lib/brand";

function link(name: string | RegExp) {
  return screen.getByRole("link", { name });
}

const show = async () => render(await WelcomePage());

beforeEach(() => {
  conciergeOpenNow.mockResolvedValue(true);
  feeExampleNow.mockResolvedValue(null);
});

describe("home page", () => {
  // The message leads (planning decision 71); the real screens are the proof, then the pricing.
  const hero = () => screen.getByRole("heading", { level: 1 }).closest("section")!;
  const promises = () => screen.getByRole("region", { name: "What we promise" });
  const screens = () => screen.getByRole("region", { name: "See it at work." });

  it("leads with the message: an AI that shops for your people, with your yes (ALL-209)", async () => {
    await show();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("An AI that shops for your people. Only with your yes.");
    expect(hero()).toHaveTextContent(/agentic shopping to everyday people/);
    expect(screen.queryByText(/Lots is broken/)).not.toBeInTheDocument();
  });

  it("the hero offers Get started free, then Sign in, and no tour button (ALL-209)", async () => {
    await show();
    const h = within(hero());
    const start = h.getByRole("link", { name: "Get started free" });
    expect(start).toHaveAttribute("href", "/auth/sign-up?next=/give");
    expect(start).toHaveClass("bg-primary");
    expect(h.queryByRole("link", { name: "Take the tour" })).toBeNull();
    expect(h.queryByRole("button")).toBeNull();
    expect(h.getByRole("link", { name: "Already have an account? Sign in" })).toHaveAttribute("href", "/auth/login");
  });

  it("beside the message, a real shared list offers a free list of your own (ALL-209)", async () => {
    await show();
    const card = within(hero()).getByRole("complementary", { name: "Gift lists" });
    const c = within(card);
    expect(c.getByRole("heading", { level: 2, name: "Want gifts instead? Make your list." })).toBeInTheDocument();
    expect(c.getByRole("link", { name: "Start your free list" })).toHaveAttribute("href", "/auth/sign-up");
    const imgs = c.getAllByRole("img");
    expect(imgs.map((i) => i.getAttribute("src"))).toEqual([
      expect.stringContaining("s4-list-light.webp"),
      expect.stringContaining("s4-list-dark.webp"),
    ]);
    // On a phone the card comes right after the buttons and Sign in.
    const signIn = within(hero()).getByRole("link", { name: "Already have an account? Sign in" });
    expect(signIn.compareDocumentPosition(card)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("four promises sit beside the launch video: the work, safety, real costs, honesty (ALL-209)", async () => {
    await show();
    expect(screens()).toContainElement(promises());
    expect(screens()).toContainElement(screen.getByLabelText("GiftsAF in 45 seconds"));
    const p = within(promises());
    // The numbers are decoration (aria-hidden), so the names are the titles alone.
    expect(p.getAllByRole("heading", { level: 3 }).map((h) => h.textContent!.replace(/^\d/, ""))).toEqual([
      "It does the work",
      "Safe by design",
      "Real costs only",
      "Honest, always",
    ]);
    expect(promises()).toHaveTextContent(/approve every purchase/);
    expect(promises()).toHaveTextContent(/most you'll pay/);
    expect(promises()).toHaveTextContent(/card stays with Stripe/);
    expect(promises()).toHaveTextContent(/No markup, no subscription/);
    // Every part of the fee is named, hosting included.
    expect(promises()).toHaveTextContent("the ordering service, the AI, hosting and the card fee");
    expect(promises()).toHaveTextContent(/ordered and when it's delivered/);
    // There's no shipped email, so the page doesn't promise one.
    expect(promises()).not.toHaveTextContent(/shipped/);
  });

  it("credits James Allen, then Aaron Allen, each linked to LinkedIn (ALL-209)", async () => {
    await show();
    for (const where of [promises(), screen.getByRole("contentinfo")]) {
      const james = within(where).getByRole("link", { name: "James Allen" });
      const aaron = within(where).getByRole("link", { name: "Aaron Allen" });
      expect(james).toHaveAttribute("href", "https://www.linkedin.com/in/ja-james-allen/");
      expect(aaron).toHaveAttribute("href", "https://www.linkedin.com/in/aarontallen/");
      expect(james.compareDocumentPosition(aaron)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      // Same weight for both (owner, 2026-12-04).
      expect(james).toHaveClass("font-bold");
      expect(aaron).toHaveClass("font-bold");
    }
  });

  it("the real screens come right after the hero, then the pricing, with no second list or concierge pitch (ALL-209)", async () => {
    const { container } = await show();
    expect(hero().nextElementSibling).toBe(screens());
    expect(within(screens()).getAllByRole("figure")).toHaveLength(6);
    const pricing = screen.getByRole("heading", { name: "You pay the gift, plus what it costs us. That's it." }).closest("section")!;
    expect(screens().nextElementSibling).toBe(pricing.parentElement!.parentElement);
    expect(container).not.toHaveTextContent("Your wish list, one text away.");
    expect(document.getElementById("concierge")).toBeNull();
    // The tour lives in How it works only.
    expect(screen.getAllByRole("link", { name: "Take the tour" })).toHaveLength(1);
  });

  it("with the concierge closed, the buttons read Start a list free and the pricing stays (AC-13)", async () => {
    conciergeOpenNow.mockResolvedValue(false);
    await show();
    expect(screen.queryByRole("link", { name: "Get started free" })).toBeNull();
    for (const link of screen.getAllByRole("link", { name: "Start a list free" })) expect(link).toHaveAttribute("href", "/auth/sign-up");
    expect(screen.getByRole("heading", { name: "You pay the gift, plus what it costs us. That's it." })).toBeInTheDocument();
  });

  it("the footer links Terms and Privacy, and gives hello@ and support@ (ALL-209)", async () => {
    await show();
    const footer = within(screen.getByRole("contentinfo"));
    expect(footer.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "/privacy");
    expect(footer.getByRole("link", { name: "Terms" })).toHaveAttribute("href", "/terms");
    expect(footer.getByRole("link", { name: "hello@giftsaf.com" })).toHaveAttribute("href", "mailto:hello@giftsaf.com");
    expect(footer.getByRole("link", { name: "support@giftsaf.com" })).toHaveAttribute("href", "mailto:support@giftsaf.com");
  });

  it("the bar has Sign in and How it works, and nothing says invite only (AC-1, AC-2)", async () => {
    const { container } = await show();
    expect(link("Sign in")).toHaveAttribute("href", "/auth/login");
    expect(container).not.toHaveTextContent(/alpha/i);
    expect(container).not.toHaveTextContent(/invite/i);
    expect(link("How it works")).toHaveAttribute("href", "#how-it-works");
  });

  it("is honest about what works today", async () => {
    await show();
    const cards: [string, string][] = [
      ["Your gift list", "Works now"],
      ["Your gift agent", "Works now"],
      ["Buy-me-a-drink shirts", "Later"],
    ];
    for (const [title, status] of cards) {
      const card = screen.getByRole("heading", { name: title }).closest("article")!;
      expect(within(card).getByText(status)).toBeInTheDocument();
    }
    const agent = screen.getByRole("heading", { name: "Your gift agent" }).closest("article")!;
    expect(agent).toHaveTextContent("It remembers your people, finds the gift, and buys it only with your yes.");
    expect(screen.queryByText(/Being built|In testing/)).toBeNull();
  });

  it("the cost screen's caption carries today's fee from the settings, priced for its own gift (ALL-209)", async () => {
    feeExampleNow.mockResolvedValue({ totalCents: 213, orderingCents: 100, aiCents: 25, hostingCents: 20, cardCents: 68 });
    await show();
    expect(feeExampleNow).toHaveBeenCalledWith(1064);
    expect(screens()).toHaveTextContent("It was $2.69 then; today it's $2.13: $1.00 ordering, $0.25 AI suggestions, $0.20 hosting, $0.68 card fee.");
  });

  it("How it works leads to the concierge tour (ALL-209)", async () => {
    await show();
    const how = document.getElementById("how-it-works")!;
    expect(within(how).getByRole("link", { name: "Take the tour" })).toHaveAttribute("href", "/tour");
  });

  it("shows how it'll work: the concierge loop, in four steps (ALL-56)", async () => {
    await show();
    const how = document.getElementById("how-it-works")!;
    const steps = within(how).getAllByRole("listitem");
    expect(steps.map((s) => s.querySelector("span > span")?.textContent)).toEqual([
      "Tell us who you buy for",
      "It learns them",
      "It tells you when",
      "You tap yes",
    ]);
    expect(within(how).getByText("It's ordered and delivered.")).toBeInTheDocument();
    expect(screen.getByText("Nothing is ever bought without your OK.")).toBeInTheDocument();
  });

  it("asks for feedback and credits the builders", async () => {
    await show();
    expect(screen.getByRole("button", { name: "Send feedback" })).not.toHaveAttribute("href");
    expect(screen.getByRole("contentinfo")).toHaveTextContent("GiftsAF · made by James Allen & Aaron Allen");
  });

  it("sets a title and description for sharing, saying ordered and delivered rather than shipped", async () => {
    expect(metadata.title).toBe(APP_NAME);
    expect(metadata.description).toBe("Gifting, handled AF. We remember the dates and find the gift. You tap yes; it's ordered and delivered.");
  });

  it("nothing on the page promises to ship it", async () => {
    const { container } = await show();
    expect(container).not.toHaveTextContent(/ship it/i);
  });
});
