import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { AppScreens, SCREENS } from "../app-screens";

const captions = () => within(screen.getByRole("list", { name: "App screens" })).getAllByRole("listitem");
const pictures = () => screen.getAllByTestId("tour-picture");

afterEach(() => vi.restoreAllMocks());

describe("the real app screens", () => {
  it("the phone tour runs Get, then Give: all seven captions and pictures, the first one showing", () => {
    render(<AppScreens />);
    expect(SCREENS.map((s) => s.title)).toEqual([
      "Your list, from any store",
      "It remembers your people",
      "Everything about one person",
      "It fills this in for you",
      "Their list, with photos",
      "Every cost, line by line",
      "Always know where it is",
    ]);
    const items = captions();
    expect(items).toHaveLength(7);
    for (const [i, item] of items.entries()) {
      expect(item).toHaveTextContent(i === 0 ? "Gift list" : `Gift concierge · ${i} of 6`);
      expect(item).toHaveTextContent(SCREENS[i].title);
      expect(item).toHaveTextContent(SCREENS[i].tag);
      const imgs = within(pictures()[i]).getAllByRole("img", { hidden: true });
      expect(imgs).toHaveLength(2);
      expect(imgs[0].getAttribute("src")).toContain(`${SCREENS[i].file}-light.webp`);
      expect(imgs[0]).toHaveClass("dark:hidden");
      expect(imgs[0]).toHaveAttribute("alt", `${SCREENS[i].title}: the GiftsAF app on a phone`);
      expect(imgs[1].getAttribute("src")).toContain(`${SCREENS[i].file}-dark.webp`);
      expect(imgs[1]).toHaveClass("hidden", "dark:block");
    }
    expect(items[0]).toHaveAttribute("data-active");
    expect(pictures()[0]).toHaveAttribute("data-active");
    expect(pictures()[1]).not.toHaveAttribute("data-active");
    expect(screen.getByTestId("tour-chapter")).toHaveTextContent("GetGift list");
  });

  it("each dot is labelled with its screen and scrolls to that caption", () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    render(<AppScreens />);
    const dots = within(screen.getByRole("group", { name: "Choose a screen" })).getAllByRole("button");
    expect(dots.map((d) => d.getAttribute("aria-label"))).toEqual(SCREENS.map((s) => s.title));
    expect(dots[0]).toHaveAttribute("aria-current", "true");
    fireEvent.click(dots[3]);
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  it("opens with the holiday launch video: its poster until tapped, with sound and the music credit, nothing loaded until then", () => {
    render(<AppScreens />);
    const section = screen.getByRole("region", { name: "Get gifts. Give gifts." });
    const video = within(section).getByLabelText("GiftsAF in 45 seconds") as HTMLVideoElement;
    expect(video.tagName).toBe("VIDEO");
    expect(video).toHaveAttribute("poster", "/home/demo-poster.webp");
    expect(video).toHaveAttribute("preload", "none");
    expect(video).toHaveAttribute("controls");
    expect(video).toHaveAttribute("playsinline");
    expect(video.muted).toBe(false);
    expect(section).toHaveTextContent(`🎵 "Jingle Bells" by Kevin MacLeod (incompetech.com), CC BY 3.0`);
    expect(video.autoplay).toBe(false);
    expect(video.querySelector("source")).toHaveAttribute("src", "/home/demo.mp4");
    // Above the seven screens.
    expect(video.compareDocumentPosition(pictures()[0])).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("the cost screen's caption gives today's fee split, from the settings (ALL-209)", () => {
    render(<AppScreens fee={{ totalCents: 213, orderingCents: 100, aiCents: 25, hostingCents: 20, cardCents: 68, cardBps: 290, cardFixedCents: 30, thenCents: 269 }} />);
    expect(captions()[5]).toHaveTextContent(
      "It was $2.69 then; today it's $2.13: $1.00 ordering, $0.25 AI suggestions, $0.20 hosting, $0.68 card fee.",
    );
  });

  it("with the settings unreadable, the cost caption leaves today's split out", () => {
    render(<AppScreens fee={null} />);
    expect(captions()[5]).not.toHaveTextContent(/today/);
  });

  it("What we know says it fills itself in, from the sources it really has (ALL-209)", () => {
    render(<AppScreens />);
    expect(captions()[3]).toHaveTextContent("It learns as you go. Snap a page or email a note, and add anything yourself.");
  });

  it("every screen has its light and dark picture, and matches the capture list", () => {
    const shots = JSON.parse(readFileSync(path.join(process.cwd(), "scripts/home-shots.json"), "utf8")) as { screens: { file: string }[] };
    expect(shots.screens.map((s) => s.file)).toEqual(SCREENS.map((s) => s.file));
    // The cost screen carries its payment's goods and fee, for the caption.
    const cost = shots.screens.find((s) => s.file === "s5-costs") as { goodsCents?: unknown; feeCents?: unknown };
    expect(Number.isInteger(cost.goodsCents) && Number.isInteger(cost.feeCents)).toBe(true);
    for (const s of SCREENS) {
      for (const t of ["light", "dark"]) expect(existsSync(path.join(process.cwd(), `public/home/screens/${s.file}-${t}.webp`))).toBe(true);
    }
  });

  it("loads the pictures lazily", () => {
    render(<AppScreens />);
    for (const img of screen.getAllByRole("img", { hidden: true })) expect(img).toHaveAttribute("loading", "lazy");
  });

  it("a missing picture leaves a plain card with the caption, never a broken image", () => {
    render(<AppScreens />);
    const first = pictures()[0];
    fireEvent.error(within(first).getAllByRole("img")[0]);
    expect(within(first).queryByRole("img")).toBeNull();
    expect(within(first).getByTestId("screen-fallback")).toHaveTextContent("Your list, from any store");
    // The others are untouched.
    expect(within(pictures()[1]).getAllByRole("img", { hidden: true })).toHaveLength(2);
  });
});
