import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import TermsPage from "@/app/terms/page";

const section = (name: string) => screen.getByRole("heading", { level: 2, name }).closest("section")!;

describe("the terms page", () => {
  it("covers each part of AC-24 and names GiftsAF, not a person", () => {
    render(<TermsPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Terms" })).toBeInTheDocument();
    for (const name of [
      "What GiftsAF does",
      "Your account",
      "Lists and claims",
      "Buying a gift",
      "The fee",
      "Cancellations and returns",
      "Deliveries",
      "Using GiftsAF fairly",
      "Privacy",
      "Our responsibility",
      "Changes",
      "Reaching us",
    ]) {
      expect(screen.getByRole("heading", { level: 2, name })).toBeInTheDocument();
    }
    expect(screen.getByRole("main")).not.toHaveTextContent(/aaron/i);
  });

  it("says you approve every gift and never pay more than the most you'll pay", () => {
    render(<TermsPage />);
    expect(section("Buying a gift")).toHaveTextContent("You approve every gift before we buy it");
    expect(section("Buying a gift")).toHaveTextContent("Most you'll pay");
  });

  it("gives the fee in the longer wording, with no commission", () => {
    render(<TermsPage />);
    const fee = section("The fee");
    expect(fee).toHaveTextContent("You pay the gift, plus what it costs us. That's it.");
    expect(fee).toHaveTextContent("we don't earn a commission on the gifts we buy for you");
    expect(fee).not.toHaveTextContent(/exact/i);
  });

  it("says who sells the goods, and links privacy and the support address", () => {
    render(<TermsPage />);
    expect(section("Buying a gift")).toHaveTextContent("The store, through our ordering partner, sells and ships");
    expect(screen.getAllByRole("link", { name: "Privacy policy" })[0]).toHaveAttribute("href", "/privacy");
    expect(screen.getByRole("link", { name: "allensforever711@gmail.com" })).toHaveAttribute(
      "href",
      "mailto:allensforever711@gmail.com",
    );
  });
});
