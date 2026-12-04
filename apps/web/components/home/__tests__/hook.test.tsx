import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Hook } from "../hook";

describe("Hook, the concierge half of the home page", () => {
  it("open: Get started free goes to sign-up and then Give, with no request wording (AC-13)", () => {
    const { container } = render(<Hook open />);
    expect(screen.getByRole("link", { name: "Get started free" })).toHaveAttribute("href", "/auth/sign-up?next=/give");
    // One button, to save room on the first screen (owner, 2026-12-04); the tour stays at /tour.
    expect(screen.queryByRole("link", { name: "Take the tour" })).toBeNull();
    expect(container).toHaveTextContent("Free to set up. Add a card when you want gift ideas. Nothing is bought without your yes.");
    expect(container).not.toHaveTextContent(/request/i);
    expect(container).not.toHaveTextContent(/a few at a time/i);
    expect(container).not.toHaveTextContent(/where we're heading/i);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("closed: Start a list free goes to plain sign-up, and the copy doesn't promise the concierge (AC-13)", () => {
    const { container } = render(<Hook open={false} />);
    expect(screen.getByRole("link", { name: "Start a list free" })).toHaveAttribute("href", "/auth/sign-up");
    expect(screen.queryByRole("link", { name: "Get started free" })).toBeNull();
    expect(container).not.toHaveTextContent(/add a card/i);
    expect(container).not.toHaveTextContent(/request/i);
  });
});
