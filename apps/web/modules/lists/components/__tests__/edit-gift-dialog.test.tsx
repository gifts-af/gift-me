import { beforeAll, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Gift } from "@/modules/lists/lib/lists";
import { MAX_NOTE_LENGTH } from "@/modules/lists/lib/limits";
import EditGiftDialog from "../edit-gift-dialog";

beforeAll(() => {
  // jsdom has <dialog> but not its modal methods.
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
  };
});

const socks: Gift = {
  id: "g1",
  name: "Wool socks",
  priceCents: 1500,
  imageUrl: null,
  productUrl: "https://www.amazon.com/dp/B0EXAMPLE1",
  asin: "B0EXAMPLE1",
  source: "amazon-url",
  addedAt: 0,
  note: null,
  favorite: false,
};

function open(gift: Gift = socks) {
  const onSave = vi.fn();
  const onClose = vi.fn();
  render(<EditGiftDialog gift={gift} onSave={onSave} onClose={onClose} />);
  return { onSave, onClose };
}

describe("EditGiftDialog (ALL-192)", () => {
  it("starts with the gift's name, price and note, and says who sees the note", () => {
    open({ ...socks, note: "Size M" });
    expect(screen.getByRole("dialog", { name: "Edit gift" })).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("Wool socks");
    expect(screen.getByLabelText("Price")).toHaveValue("15.00");
    const note = screen.getByLabelText(/Note/);
    expect(note).toHaveValue("Size M");
    expect(note).toHaveAccessibleDescription("Shown to people you share your list with.");
    expect(note).toHaveAttribute("maxlength", String(MAX_NOTE_LENGTH));
  });

  it("AC-2: saves a new note with the name and price, trimmed, keeping the rest of the gift", async () => {
    const user = userEvent.setup();
    const { onSave, onClose } = open();
    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "  Grey wool socks ");
    await user.clear(screen.getByLabelText("Price"));
    await user.type(screen.getByLabelText("Price"), "$16.50");
    await user.type(screen.getByLabelText(/Note/), "  Size M, the grey ones ");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith({
      ...socks,
      name: "Grey wool socks",
      priceCents: 1650,
      note: "Size M, the grey ones",
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("AC-2: clearing the note saves none", async () => {
    const user = userEvent.setup();
    const { onSave } = open({ ...socks, note: "Size M" });
    await user.clear(screen.getByLabelText(/Note/));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith({ ...socks, note: null });
  });

  it("AC-4: Cancel drops the changes", async () => {
    const user = userEvent.setup();
    const { onSave, onClose } = open();
    await user.type(screen.getByLabelText(/Note/), "Size M");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("AC-4: closing the dialog (Esc) drops the changes", async () => {
    const user = userEvent.setup();
    const { onSave, onClose } = open();
    await user.type(screen.getByLabelText(/Note/), "Size M");
    fireEvent(screen.getByRole("dialog"), new Event("close"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("won't save without a name or with a bad price, and says why", async () => {
    const user = userEvent.setup();
    const { onSave } = open();
    await user.clear(screen.getByLabelText("Name"));
    await user.clear(screen.getByLabelText("Price"));
    await user.type(screen.getByLabelText("Price"), "abc");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText("Give the gift a name.")).toBeInTheDocument();
    expect(screen.getByText("Enter a price like 24.99.")).toBeInTheDocument();
  });

  it("AC-6: says nothing about claims", () => {
    open();
    expect(screen.getByRole("dialog").textContent).not.toMatch(/claim/i);
  });
});

describe("EditGiftDialog: the link (T128)", () => {
  it("starts with the gift's link", () => {
    open();
    expect(screen.getByLabelText(/Link/)).toHaveValue("https://www.amazon.com/dp/B0EXAMPLE1");
  });

  it("a new Amazon link saves with its own ASIN, and the gift is no longer marked unavailable", async () => {
    const user = userEvent.setup();
    const { onSave } = open({ ...socks, unavailable: true });
    expect(screen.getByText("Amazon isn't selling this any more. Paste a link to where it's sold now.")).toBeInTheDocument();
    await user.clear(screen.getByLabelText(/Link/));
    await user.type(screen.getByLabelText(/Link/), " https://www.amazon.com/dp/B0EXAMPLE2 ");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith({ ...socks, productUrl: "https://www.amazon.com/dp/B0EXAMPLE2", asin: "B0EXAMPLE2", unavailable: false });
  });

  it("a link to another store drops the old ASIN", async () => {
    const user = userEvent.setup();
    const { onSave } = open();
    await user.clear(screen.getByLabelText(/Link/));
    await user.type(screen.getByLabelText(/Link/), "https://www.walmart.com/ip/123");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith({ ...socks, productUrl: "https://www.walmart.com/ip/123", asin: null, unavailable: false });
  });

  it("clearing the link saves the gift with none", async () => {
    const user = userEvent.setup();
    const { onSave } = open();
    await user.clear(screen.getByLabelText(/Link/));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith({ ...socks, productUrl: null, asin: null, unavailable: false });
  });

  it("won't save something that isn't a web link, and says why", async () => {
    const user = userEvent.setup();
    const { onSave } = open();
    await user.clear(screen.getByLabelText(/Link/));
    await user.type(screen.getByLabelText(/Link/), "javascript:alert(1)");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText("Paste a web link (https://…).")).toBeInTheDocument();
  });

  it("cleans a new link as adding one does: no sign-in details, tracking or #part", async () => {
    const user = userEvent.setup();
    const { onSave } = open();
    await user.clear(screen.getByLabelText(/Link/));
    await user.type(screen.getByLabelText(/Link/), "https://me:pw@www.walmart.com/ip/123?utm_source=x#reviews");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith({ ...socks, productUrl: "https://www.walmart.com/ip/123", asin: null, unavailable: false });
  });

  it("won't save a link too long to keep", async () => {
    const { onSave } = open();
    fireEvent.change(screen.getByLabelText(/Link/), { target: { value: `https://www.walmart.com/ip/${"1".repeat(2100)}` } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText("Paste a web link (https://…).")).toBeInTheDocument();
  });
});
