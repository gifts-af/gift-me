import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { Gift } from "@/modules/lists/lib/lists";
import GiftCard from "../gift-card";

const baseGift: Gift = {
  id: "g1",
  name: "Sony WH-1000XM4",
  priceCents: 34800,
  imageUrl: "https://images-na.ssl-images-amazon.com/images/P/B0863TXGM3.01._SCLZZZZZZZ_.jpg",
  productUrl: "https://amazon.com/dp/B0863TXGM3",
  asin: "B0863TXGM3",
  source: "amazon-fixture",
  addedAt: 0,
  note: null,
  favorite: false,
};

// jsdom never fetches the image, so naturalWidth is always 0 by default.
// Spoof it before firing load to simulate what the browser reports.
function fireLoad(img: HTMLElement, naturalWidth: number) {
  Object.defineProperty(img, "naturalWidth", { configurable: true, value: naturalWidth });
  fireEvent.load(img);
}

describe("GiftCard image handling", () => {
  it("keeps the image when it loads at a real size", () => {
    render(<GiftCard gift={baseGift} onRemove={() => {}} />);
    const img = screen.getByRole("presentation", { hidden: true });
    fireLoad(img, 500);
    expect(screen.getByRole("presentation", { hidden: true })).toBeInTheDocument();
    expect(screen.queryByTestId("gift-photo-placeholder")).not.toBeInTheDocument();
  });

  it('shows the GiftsAF tag when the image loads as a 1x1 placeholder', () => {
    render(<GiftCard gift={baseGift} onRemove={() => {}} />);
    const img = screen.getByRole("presentation", { hidden: true });
    fireLoad(img, 1);
    expect(screen.getByTestId("gift-photo-placeholder")).toBeInTheDocument();
    expect(screen.queryByRole("presentation", { hidden: true })).not.toBeInTheDocument();
  });

  it('shows the GiftsAF tag when the image errors', () => {
    render(<GiftCard gift={baseGift} onRemove={() => {}} />);
    fireEvent.error(screen.getByRole("presentation", { hidden: true }));
    expect(screen.getByTestId("gift-photo-placeholder")).toBeInTheDocument();
  });

  it('shows the GiftsAF tag from the start when imageUrl is null', () => {
    render(<GiftCard gift={{ ...baseGift, imageUrl: null }} onRemove={() => {}} />);
    expect(screen.getByTestId("gift-photo-placeholder")).toBeInTheDocument();
    expect(screen.queryByRole("presentation", { hidden: true })).not.toBeInTheDocument();
  });

  it("calls onRemove with the gift id", () => {
    const onRemove = vi.fn<(id: string) => void>();
    render(<GiftCard gift={baseGift} onRemove={onRemove} />);
    fireEvent.click(screen.getByRole("button", { name: /Remove Sony WH-1000XM4/ }));
    expect(onRemove).toHaveBeenCalledWith("g1");
  });
});

describe("GiftCard store link (ALL-10)", () => {
  it("names Amazon for an Amazon gift", () => {
    render(<GiftCard gift={baseGift} onRemove={() => {}} />);
    expect(screen.getByRole("link", { name: /View on Amazon/ })).toBeInTheDocument();
  });

  it("names the store for a gift from another store", () => {
    const walmart = {
      ...baseGift,
      imageUrl: null,
      productUrl: "https://www.walmart.com/ip/Great-Value-Rice/10315394",
      asin: null,
      source: "store-url",
    };
    render(<GiftCard gift={walmart} onRemove={() => {}} />);
    expect(screen.getByRole("link", { name: /View on walmart\.com/ })).toHaveAttribute(
      "href",
      "https://www.walmart.com/ip/Great-Value-Rice/10315394",
    );
  });

  describe("a note and editing (ALL-192)", () => {
    it("shows the note under the price", () => {
      render(<GiftCard gift={{ ...baseGift, note: "Size M, the grey ones" }} />);
      expect(screen.getByText("“Size M, the grey ones”")).toBeInTheDocument();
    });

    it("shows nothing extra without a note", () => {
      const { container } = render(<GiftCard gift={baseGift} />);
      expect(container.textContent).not.toContain("“");
    });

    it("AC-1: has an Edit button that opens the gift", () => {
      const onEdit = vi.fn();
      render(<GiftCard gift={baseGift} onRemove={() => {}} onEdit={onEdit} />);
      fireEvent.click(screen.getByRole("button", { name: "Edit Sony WH-1000XM4" }));
      expect(onEdit).toHaveBeenCalledWith(baseGift);
    });

    it("Remove removes without opening the gift", () => {
      const onEdit = vi.fn();
      const onRemove = vi.fn();
      render(<GiftCard gift={baseGift} onRemove={onRemove} onEdit={onEdit} />);
      fireEvent.click(screen.getByRole("button", { name: /Remove Sony/ }));
      expect(onRemove).toHaveBeenCalledWith("g1");
      expect(onEdit).not.toHaveBeenCalled();
    });

    it("has no Edit button on a shared list", () => {
      render(<GiftCard gift={baseGift} />);
      expect(screen.queryByRole("button", { name: /Edit/ })).not.toBeInTheDocument();
    });
  });
});

describe("GiftCard favorites", () => {
  it("AC-1, AC-2: on My list, a star toggle names the gift and says whether it's on", () => {
    const onFavorite = vi.fn();
    const { rerender } = render(<GiftCard gift={baseGift} onRemove={() => {}} onFavorite={onFavorite} />);
    const star = screen.getByRole("button", { name: "Mark Sony WH-1000XM4 as a favorite" });
    expect(star).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(star);
    expect(onFavorite).toHaveBeenCalledWith(baseGift);

    rerender(<GiftCard gift={{ ...baseGift, favorite: true }} onRemove={() => {}} onFavorite={onFavorite} />);
    expect(screen.getByRole("button", { name: "Remove Sony WH-1000XM4 from favorites" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("AC-4: at the limit, an unstarred gift's star is disabled, but a favorite can always be un-starred", () => {
    const { rerender } = render(<GiftCard gift={baseGift} onFavorite={() => {}} favoriteDisabled />);
    expect(screen.getByRole("button", { name: "Mark Sony WH-1000XM4 as a favorite" })).toBeDisabled();
    rerender(<GiftCard gift={{ ...baseGift, favorite: true }} onFavorite={() => {}} favoriteDisabled />);
    expect(screen.getByRole("button", { name: "Remove Sony WH-1000XM4 from favorites" })).toBeEnabled();
  });

  it("AC-2, AC-3: a favorite's card is tinted; a plain one isn't", () => {
    const { container, rerender } = render(<GiftCard gift={{ ...baseGift, favorite: true }} />);
    const card = container.querySelector("article")!;
    expect(card).toHaveAttribute("data-favorite", "true");
    expect(card).toHaveClass("bg-favorite");
    expect(card).not.toHaveClass("bg-card");
    rerender(<GiftCard gift={baseGift} />);
    expect(container.querySelector("article")).toHaveClass("bg-card");
    expect(container.querySelector("article")).not.toHaveAttribute("data-favorite");
  });

  it("AC-6: read-only, a favorite shows a star that isn't a button, and a plain gift shows none", () => {
    const { rerender } = render(<GiftCard gift={{ ...baseGift, favorite: true }} />);
    expect(screen.getByRole("img", { name: "Favorite" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /favorite/i })).not.toBeInTheDocument();
    rerender(<GiftCard gift={baseGift} />);
    expect(screen.queryByRole("img", { name: "Favorite" })).not.toBeInTheDocument();
  });
});

describe("GiftCard: a gift the store no longer sells (T128)", () => {
  it("on My list, says so and that a new link fixes it", () => {
    render(<GiftCard gift={{ ...baseGift, unavailable: true }} onEdit={() => {}} />);
    expect(screen.getByText("Amazon isn't selling this any more.")).toBeInTheDocument();
    expect(screen.getByText("Edit it to add a new link.")).toBeInTheDocument();
  });

  it("on a shared list, says so, without the owner's fix", () => {
    render(<GiftCard gift={{ ...baseGift, unavailable: true }} />);
    expect(screen.getByText("Amazon isn't selling this any more.")).toBeInTheDocument();
    expect(screen.queryByText(/new link/)).not.toBeInTheDocument();
  });

  it("a buyable gift says nothing about it", () => {
    render(<GiftCard gift={baseGift} />);
    expect(screen.queryByText(/isn't selling/)).not.toBeInTheDocument();
  });
});
