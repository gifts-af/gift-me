import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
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
      "It learns what they like",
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
