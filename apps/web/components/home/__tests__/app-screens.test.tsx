import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { AppScreens, SCREENS } from "../app-screens";

describe("the real app screens", () => {
  it("shows six screens, each a light and a dark picture with a plain caption", () => {
    render(<AppScreens />);
    const section = screen.getByRole("region", { name: "See it at work." });
    const figures = within(section).getAllByRole("figure");
    expect(figures).toHaveLength(6);
    expect(SCREENS.map((s) => s.title)).toEqual([
      "It remembers your people",
      "Everything about one person",
      "It fills this in for you",
      "Their list, with photos",
      "Every cost, line by line",
      "Always know where it is",
    ]);
    for (const [i, figure] of figures.entries()) {
      const imgs = within(figure).getAllByRole("img");
      expect(imgs).toHaveLength(2);
      expect(imgs[0].getAttribute("src")).toContain(`${SCREENS[i].file}-light.webp`);
      expect(imgs[0]).toHaveClass("dark:hidden");
      expect(imgs[1].getAttribute("src")).toContain(`${SCREENS[i].file}-dark.webp`);
      expect(imgs[1]).toHaveClass("hidden", "dark:block");
      expect(within(figure).getByText(SCREENS[i].title)).toBeInTheDocument();
    }
  });

  it("opens with the launch video: its poster until tapped, muted, and nothing loaded until then", () => {
    render(<AppScreens />);
    const section = screen.getByRole("region", { name: "See it at work." });
    const video = within(section).getByLabelText("GiftsAF in 45 seconds") as HTMLVideoElement;
    expect(video.tagName).toBe("VIDEO");
    expect(video).toHaveAttribute("poster", "/home/demo-poster.webp");
    expect(video).toHaveAttribute("preload", "none");
    expect(video).toHaveAttribute("controls");
    expect(video).toHaveAttribute("playsinline");
    expect(video.muted).toBe(true);
    expect(video.autoplay).toBe(false);
    expect(video.querySelector("source")).toHaveAttribute("src", "/home/demo.mp4");
    // Above the six screens.
    expect(video.compareDocumentPosition(within(section).getAllByRole("figure")[0])).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("the cost screen's caption gives today's fee split, from the settings (ALL-209)", () => {
    render(<AppScreens fee={{ totalCents: 213, orderingCents: 100, aiCents: 25, hostingCents: 20, cardCents: 68, cardBps: 290, cardFixedCents: 30, thenCents: 269 }} />);
    const costs = screen.getAllByRole("figure")[4];
    expect(costs).toHaveTextContent(
      "It was $2.69 then; today it's $2.13: $1.00 ordering, $0.25 AI suggestions, $0.20 hosting, $0.68 card fee.",
    );
  });

  it("with the settings unreadable, the cost caption leaves today's split out", () => {
    render(<AppScreens fee={null} />);
    expect(screen.getAllByRole("figure")[4]).not.toHaveTextContent(/Today/);
  });

  it("What we know says it fills itself in, from the sources it really has (ALL-209)", () => {
    render(<AppScreens />);
    expect(screen.getAllByRole("figure")[2]).toHaveTextContent(
      "It learns as you go. Snap a page or email a note, and add anything yourself.",
    );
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

  it("the sideways-scrolling row can be reached by keyboard", () => {
    render(<AppScreens />);
    expect(screen.getByRole("group", { name: "App screens" })).toHaveAttribute("tabindex", "0");
  });

  it("loads the pictures lazily", () => {
    render(<AppScreens />);
    for (const img of screen.getAllByRole("img")) expect(img).toHaveAttribute("loading", "lazy");
  });

  it("a missing picture leaves a plain card with the caption, never a broken image", () => {
    render(<AppScreens />);
    const first = screen.getAllByRole("figure")[0];
    fireEvent.error(within(first).getAllByRole("img")[0]);
    expect(within(first).queryByRole("img")).toBeNull();
    expect(within(first).getByTestId("screen-fallback")).toHaveTextContent("It remembers your people");
    // The others are untouched.
    expect(within(screen.getAllByRole("figure")[1]).getAllByRole("img")).toHaveLength(2);
  });
});
