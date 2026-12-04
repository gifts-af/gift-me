import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Pricing } from "../pricing";

describe("Pricing (AC-23)", () => {
  it("has the heading and the long wording, with no commission and nothing called exact", () => {
    const { container } = render(<Pricing />);
    expect(screen.getByRole("heading", { name: "You pay the gift, plus what it costs us. That's it." })).toBeInTheDocument();
    expect(container).toHaveTextContent(
      "GiftsAF has no markup or subscription, and we don't earn a commission on the gifts we buy for you.",
    );
    for (const cost of [
      "the store order",
      "the AI that finds ideas, including the ones nobody picks",
      "the infrastructure that runs the app",
      "the card company's cut",
    ]) {
      expect(screen.getByText(cost)).toBeInTheDocument();
    }
    expect(container).toHaveTextContent(
      "Every gift's fee breakdown shows those lines. We all share the cost of keeping GiftsAF going, so it stays cheap for everyone.",
    );
    expect(container).not.toHaveTextContent(/exact/i);
    expect(container).not.toHaveTextContent(/yet/i);
  });

  it("puts what it's given under the words", () => {
    render(
      <Pricing>
        <a href="/x">Go</a>
      </Pricing>,
    );
    expect(screen.getByRole("link", { name: "Go" })).toBeInTheDocument();
  });
});
