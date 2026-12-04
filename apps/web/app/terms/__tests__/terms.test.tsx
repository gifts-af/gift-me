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
    expect(section("Buying a gift")).toHaveTextContent("most we'd charge");
  });

  it("says the owner can't see claims, and the promise about the most you'll pay", () => {
    render(<TermsPage />);
    expect(section("Lists and claims")).toHaveTextContent("The person whose list it is can't");
    expect(section("Buying a gift")).toHaveTextContent("if a charge ever comes out higher, we refund the difference");
    expect(document.body).not.toHaveTextContent("We never charge more");
  });

  it("mentions the temporary hold", () => {
    render(<TermsPage />);
    expect(section("Buying a gift")).toHaveTextContent("pending hold");
  });

  it("gives the fee in the longer wording, with no commission", () => {
    render(<TermsPage />);
    const fee = section("The fee");
    expect(fee).toHaveTextContent("You pay the gift, plus what it costs us. That's it.");
    expect(fee).toHaveTextContent("we don't earn a commission on the gifts we buy for you");
    expect(fee).not.toHaveTextContent(/exact/i);
  });

  it("names the fee breakdown's parts, as the fee box does", () => {
    render(<TermsPage />);
    const fee = section("The fee");
    for (const part of ["Ordering", "AI suggestions", "Hosting", "Card fee"]) expect(fee).toHaveTextContent(part);
    expect(fee).toHaveTextContent("GiftsAF keeps none of it");
    expect(fee).not.toHaveTextContent("share of running");
  });

  it("says who sells the goods, and links privacy and the support address", () => {
    render(<TermsPage />);
    expect(section("Buying a gift")).toHaveTextContent("charges your card and places the order with the store, which ships the gift");
    expect(screen.getAllByRole("link", { name: "Privacy policy" })[0]).toHaveAttribute("href", "/privacy");
    // In "Reaching us", and again in the shared footer.
    for (const link of screen.getAllByRole("link", { name: "support@giftsaf.com" })) expect(link).toHaveAttribute("href", "mailto:support@giftsaf.com");
    expect(section("Reaching us")).toHaveTextContent("support@giftsaf.com");
    expect(document.body).not.toHaveTextContent(/gmail\.com/i);
  });
});
