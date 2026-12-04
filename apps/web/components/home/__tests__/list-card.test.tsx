import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ListCard } from "../list-card";

describe("the hero's list card", () => {
  it("shows the real list in light and dark, loaded right away since it's on the first screen", () => {
    render(<ListCard />);
    const [light, dark] = screen.getAllByRole("img");
    expect(light).toHaveClass("dark:hidden");
    expect(dark).toHaveClass("hidden", "dark:block");
    for (const img of [light, dark])
      expect(img).toHaveAttribute("loading", "eager");
  });

  it("a missing picture leaves the card and its button, never a broken image", () => {
    render(<ListCard />);
    fireEvent.error(screen.getAllByRole("img")[0]);
    const card = screen.getByRole("complementary", { name: "Gift lists" });
    expect(within(card).queryByRole("img")).toBeNull();
    expect(
      within(card).getByRole("link", { name: "Start your free list" }),
    ).toBeInTheDocument();
  });
});
