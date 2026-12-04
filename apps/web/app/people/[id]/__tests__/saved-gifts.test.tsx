import { describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ListBuySlotContext, type ListBuySlot } from "@/lib/list-buy-slot";
import { SavedGifts, type ShownGift } from "../saved-gifts";

// Saved gifts on a person's page (ALL-93). The actions are faked here; the
// real ones are covered by the service tests, pgTAP and e2e/people.spec.ts.

type Result = { ok: true } | { ok: false; error: string };
type Read =
  | { ok: true; name: string | null; priceCents: number | null; imageUrl: string | null; productUrl: string }
  | { ok: false; error: string };

const REEL: ShownGift = {
  id: "g1",
  name: "Fly-fishing reel",
  priceCents: 4900,
  productUrl: "https://www.amazon.com/dp/B0TESTREEL",
  imageUrl: null,
  store: "Amazon",
};

function setup({
  gifts = [] as ShownGift[],
  read = vi.fn(async (...a: [string]): Promise<Read> => (void a, { ok: true, name: "Mug", priceCents: 1200, imageUrl: null, productUrl: "https://shop.example/mug" })),
  save = vi.fn(async (...a: [unknown, FormData]): Promise<Result> => (void a, { ok: true })),
  remove = vi.fn(async (...a: [unknown, FormData]): Promise<Result> => (void a, { ok: true })),
} = {}) {
  render(<SavedGifts personId="p1" name="Dad" gifts={gifts} readAction={read} saveAction={save} removeAction={remove} />);
  return { read, save, remove };
}

const nameField = () => screen.getByLabelText("Gift") as HTMLInputElement;
const priceField = () => screen.getByLabelText("Price") as HTMLInputElement;
const linkField = () => screen.getByLabelText("Link") as HTMLInputElement;

describe("SavedGifts", () => {
  it("says what it's for and who can see it", () => {
    setup();
    expect(screen.getByRole("heading", { name: "Saved gifts" })).toBeInTheDocument();
    expect(screen.getByText("Only you see these. Dad never does.")).toBeInTheDocument();
    expect(screen.getByText("Keep gifts you spot for Dad here.")).toBeInTheDocument();
  });

  it("fills the name and price from a pasted link, reading it once", async () => {
    const { read } = setup();
    await userEvent.click(linkField());
    await userEvent.paste("https://shop.example/mug");
    await waitFor(() => expect(nameField().value).toBe("Mug"));
    expect(priceField().value).toBe("12.00");
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith("https://shop.example/mug");
  });

  it("reads a typed link once, when you leave the field, not on every keystroke", async () => {
    const { read } = setup();
    await userEvent.type(linkField(), "https://shop.example/mug");
    expect(read).not.toHaveBeenCalled();
    await userEvent.tab();
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    expect(read).toHaveBeenCalledWith("https://shop.example/mug");
  });

  it("lets a second link replace what the first one filled in, photo included", async () => {
    const read = vi.fn(
      async (url: string): Promise<Read> =>
        url.endsWith("/a")
          ? { ok: true, name: "Mug A", priceCents: 100, imageUrl: "https://shop.example/a.jpg", productUrl: url }
          : { ok: true, name: "Mug B", priceCents: 200, imageUrl: null, productUrl: url },
    );
    setup({ read });
    await userEvent.click(linkField());
    await userEvent.paste("https://shop.example/a");
    await waitFor(() => expect(nameField().value).toBe("Mug A"));
    await userEvent.clear(linkField());
    await userEvent.paste("https://shop.example/b");
    await waitFor(() => expect(nameField().value).toBe("Mug B"));
    expect(priceField().value).toBe("2.00");
    expect((document.querySelector('input[name="image"]') as HTMLInputElement).value).toBe("");
  });

  it("drops the old link's photo once the link is cleared", async () => {
    setup({
      read: vi.fn(async (): Promise<Read> => ({ ok: true, name: "Mug", priceCents: 100, imageUrl: "https://shop.example/m.jpg", productUrl: "https://shop.example/mug" })),
    });
    await userEvent.click(linkField());
    await userEvent.paste("https://shop.example/mug");
    const image = () => (document.querySelector('input[name="image"]') as HTMLInputElement).value;
    await waitFor(() => expect(image()).toBe("https://shop.example/m.jpg"));
    await userEvent.clear(linkField());
    expect(image()).toBe("");
  });

  it("leaves a typed name alone when the read fails or comes back", async () => {
    setup({ read: vi.fn(async (): Promise<Read> => ({ ok: false, error: "nope" })) });
    await userEvent.type(nameField(), "My name");
    await userEvent.click(linkField());
    await userEvent.paste("https://shop.example/mug");
    await waitFor(() => expect(linkField().value).toBe("https://shop.example/mug"));
    expect(nameField().value).toBe("My name");
  });

  it("doesn't overwrite a name typed before the read came back", async () => {
    setup();
    await userEvent.type(nameField(), "Blue mug for Dad");
    await userEvent.click(linkField());
    await userEvent.paste("https://shop.example/mug");
    await waitFor(() => expect(priceField().value).toBe("12.00"));
    expect(nameField().value).toBe("Blue mug for Dad");
  });

  it("doesn't refill the form when a read lands after Save cleared it", async () => {
    let finish: (r: Read) => void = () => {};
    const read = vi.fn(() => new Promise<Read>((resolve) => (finish = resolve)));
    setup({ read });
    await userEvent.type(nameField(), "Mug");
    await userEvent.type(linkField(), "https://shop.example/mug");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(nameField().value).toBe(""));
    await act(async () => finish({ ok: true, name: "Late", priceCents: 500, imageUrl: null, productUrl: "https://shop.example/mug" }));
    expect(nameField().value).toBe("");
    expect(priceField().value).toBe("");
  });

  it("sends what was typed with the person, and clears the form after", async () => {
    const { save } = setup();
    await userEvent.type(nameField(), "Coffee sampler");
    await userEvent.type(priceField(), "20");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const form = save.mock.calls[0][1];
    expect([form.get("id"), form.get("name"), form.get("price"), form.get("link")]).toEqual(["p1", "Coffee sampler", "20", ""]);
    await waitFor(() => expect(nameField().value).toBe(""));
  });

  it("shows why a save failed and keeps what was typed", async () => {
    setup({ save: vi.fn(async (): Promise<Result> => ({ ok: false, error: "Enter an amount like 75 or 75.50." })) });
    await userEvent.type(nameField(), "Mug");
    await userEvent.type(priceField(), "abc");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter an amount like 75 or 75.50.");
    expect(nameField().value).toBe("Mug");
    expect(priceField().value).toBe("abc");
  });

  it("says to try again when the save can't reach the server, and keeps what was typed", async () => {
    setup({ save: vi.fn(async (): Promise<Result> => Promise.reject(new Error("offline"))) });
    await userEvent.type(nameField(), "Mug");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That didn't save. Try again.");
    expect(nameField().value).toBe("Mug");
  });

  it("saves once even when Save is tapped twice", async () => {
    let finish: (r: Result) => void = () => {};
    const save = vi.fn(() => new Promise<Result>((resolve) => (finish = resolve)));
    setup({ save });
    await userEvent.type(nameField(), "Mug");
    const button = screen.getByRole("button", { name: "Save" });
    await userEvent.click(button);
    await userEvent.click(button);
    await act(async () => finish({ ok: true }));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("lists a gift with its price and store, opening the store page in a new tab", () => {
    setup({ gifts: [REEL, { ...REEL, id: "g2", name: "Coffee sampler", priceCents: null, productUrl: null, store: null }] });
    const link = screen.getByRole("link", { name: "Fly-fishing reel" });
    expect(link).toHaveAttribute("href", "https://www.amazon.com/dp/B0TESTREEL");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText("$49.00 · Amazon")).toBeInTheDocument();
    expect(screen.getByText("No price")).toBeInTheDocument();
    expect(screen.queryByText("Keep gifts you spot for Dad here.")).not.toBeInTheDocument();
  });

  it("removes a gift", async () => {
    const { remove } = setup({ gifts: [REEL] });
    await userEvent.click(screen.getByRole("button", { name: "Remove Fly-fishing reel" }));
    await waitFor(() => expect(remove).toHaveBeenCalled());
    const form = remove.mock.calls[0][1];
    expect([form.get("id"), form.get("gift")]).toEqual(["p1", "g1"]);
  });
});

// Buy on a saved gift with a link (AC-7, AC-10), through the Buy sheet's slot (lib/list-buy-slot.tsx).
// The page decides which gifts show Buy (app/_buy/__tests__/direct-gate.test.ts); the sheet and
// its Buy page are tested in app/_buy/__tests__/sheet.test.tsx.
describe("SavedGifts Buy", () => {
  const MUG: ShownGift = { id: "g2", name: "Coffee mug", priceCents: 1200, productUrl: null, imageUrl: null, store: null };
  const slot = (o: Partial<ListBuySlot> = {}): ListBuySlot => ({ ids: ["g1"], pendingId: null, onBuy: vi.fn(), ordered: [], overlay: null, notice: null, ...o });
  const buy = (name: string) => screen.queryByRole("button", { name: `Buy ${name}` });

  function show(s: ListBuySlot | null, gifts: ShownGift[] = [REEL, MUG]) {
    const action = vi.fn(async () => ({ ok: true as const }));
    render(
      <ListBuySlotContext.Provider value={s}>
        <SavedGifts
          personId="p1"
          name="Dad"
          gifts={gifts}
          readAction={vi.fn()}
          saveAction={action}
          removeAction={action}
          header={<h1>Saved gifts for Dad</h1>}
        />
      </ListBuySlotContext.Provider>,
    );
  }

  it("AC-7: Buy on a saved gift the page lists, as the primary button; none on a gift with no link (decision D)", async () => {
    const s = slot();
    show(s);
    const b = buy("Fly-fishing reel")!;
    expect(b).toHaveTextContent("Buy");
    // The filled teal button: it must look tappable.
    expect(b.className).toContain("bg-primary");
    expect(buy("Coffee mug")).toBeNull();
    // Remove stays.
    expect(screen.getByRole("button", { name: "Remove Fly-fishing reel" })).toBeInTheDocument();
    await userEvent.click(b);
    expect(s.onBuy).toHaveBeenCalledWith("g1");
  });

  it("AC-13: no Buy without the Buy sheet (the direct buy off, or a buyer who can't buy)", () => {
    show(null);
    expect(buy("Fly-fishing reel")).toBeNull();
    expect(screen.getByRole("heading", { name: "Saved gifts for Dad" })).toBeVisible();
  });

  it("reads Checking while its price is checked, and every Buy waits", () => {
    show(slot({ ids: ["g1", "g3"], pendingId: "g1" }), [REEL, { ...REEL, id: "g3", name: "Waders" }]);
    expect(buy("Fly-fishing reel")).toHaveTextContent("Checking…");
    expect(buy("Fly-fishing reel")).toBeDisabled();
    expect(buy("Waders")).toBeDisabled();
    // A gift removed mid-check would open a Buy page that can only say it's gone.
    expect(screen.getByRole("button", { name: "Remove Fly-fishing reel" })).toBeDisabled();
  });

  it("AC-10: a saved gift on one of the buyer's orders reads Ordered, with no Buy, and stays saved", () => {
    show(slot({ ids: [], ordered: ["g1"] }));
    expect(buy("Fly-fishing reel")).toBeNull();
    expect(screen.getByText("Ordered")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Fly-fishing reel" })).toBeInTheDocument();
  });

  it("shows the Buy page in place of the screen, its header included", () => {
    show(slot({ overlay: <p>The Buy page</p> }));
    expect(screen.getByText("The Buy page")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Saved gifts for Dad", hidden: true })).not.toBeVisible();
    expect(screen.getByRole("link", { name: "Fly-fishing reel", hidden: true })).not.toBeVisible();
  });

  it("shows the sheet's line after a buy above the gifts", () => {
    show(slot({ notice: <p>Ordered for Dad&apos;s Christmas.</p> }));
    expect(screen.getByText("Ordered for Dad's Christmas.")).toBeVisible();
  });
});
