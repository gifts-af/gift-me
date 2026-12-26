import { beforeAll, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { GiftClaim, SharedGift, SharedList as SharedListData } from "@/modules/lists/lib/lists";
import { ListBuySlotContext, type ListBuySlot } from "@/lib/list-buy-slot";

const router = { refresh: vi.fn(), replace: vi.fn(), push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/modules/lists/actions/claims", () => ({ claimGift: vi.fn(), unclaimGift: vi.fn() }));
const { claimGift, unclaimGift } = await import("@/modules/lists/actions/claims");
const { default: SharedList } = await import("../shared-list");

beforeAll(() => {
  // jsdom has <dialog> but not its modal methods.
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
  };
});

const item = (id: string, name: string, claim: GiftClaim | null = null): SharedGift => ({
  id,
  name,
  priceCents: 3200,
  imageUrl: null,
  productUrl: null,
  asin: null,
  source: "manual",
  addedAt: 0,
  note: null,
  favorite: false,
  claim,
});

const guest: SharedListData["viewer"] = { signedIn: false, name: null };

// The heading fields, for tests that aren't about the heading.
const unnamed = { cardEnabled: false, ownerName: null, linkedPerson: null };

describe("SharedList", () => {
  it("scrolls to the gift the address names, and nowhere without one", () => {
    const scrolled: string[] = [];
    HTMLElement.prototype.scrollIntoView = function () {
      scrolled.push(this.id);
    };
    const list: SharedListData = { title: "t", ...unnamed, isOwner: false, viewer: guest, items: [item("a", "Kettle"), item("b", "Socks")] };
    try {
      render(<SharedList token="t" list={list} />).unmount();
      window.location.hash = "#gift-gone";
      render(<SharedList token="t" list={list} />).unmount();
      expect(scrolled).toEqual([]);
      window.location.hash = "#gift-b";
      const { rerender } = render(<SharedList token="t" list={list} />);
      rerender(<SharedList token="t" list={{ ...list, items: [...list.items] }} />);
      expect(scrolled).toEqual(["gift-b"]);
    } finally {
      window.location.hash = "";
    }
  });

  it("AC-5: shows the owner's note under the gift, signed in or out, and offers no editing", () => {
    const items = [{ ...item("a", "Wool socks"), note: "Size M, the grey ones" }];
    for (const viewer of [guest, { signedIn: true, name: "Pat" }]) {
      const view = render(<SharedList token="t" list={{ title: "t", ...unnamed, isOwner: false, viewer, items }} />);
      expect(screen.getByText("“Size M, the grey ones”")).toBeVisible();
      expect(screen.queryByRole("button", { name: /^Edit/ })).not.toBeInTheDocument();
      view.unmount();
    }
  });

  describe("where the card goes (ALL-179)", () => {
    const card = <section aria-label="Card">card</section>;
    const listFor = (viewer: SharedListData["viewer"]): SharedListData => ({
      title: "t",
      ...unnamed,
      isOwner: false,
      viewer,
      items: [item("a", "Kettle")],
    });
    const follows = (a: HTMLElement, b: HTMLElement) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

    it("signed out, the heading and claim sentence come first and the card sits above the gifts", () => {
      render(<SharedList token="t" list={listFor(guest)} top={card} />);
      const heading = screen.getByRole("heading", { level: 1 });
      const claimLine = screen.getByText(/Planning to buy something/);
      const cardEl = screen.getByRole("region", { name: "Card" });
      expect(follows(heading, cardEl)).toBe(true);
      expect(follows(claimLine, cardEl)).toBe(true);
      expect(follows(cardEl, screen.getByRole("button", { name: "Claim Kettle" }))).toBe(true);
    });

    it("signed in, the card stays above the heading", () => {
      render(<SharedList token="t" list={listFor({ signedIn: true, name: "Pat" })} top={card} />);
      expect(follows(screen.getByRole("region", { name: "Card" }), screen.getByRole("heading", { level: 1 }))).toBe(true);
    });
  });

  it("the claim box shows the name friends will see", async () => {
    const viewer = { signedIn: true, name: "Someone" };
    render(<SharedList token="t" list={{ title: "t", ...unnamed, isOwner: false, viewer, items: [item("a", "Kettle")] }} />);
    await userEvent.click(screen.getByRole("button", { name: /claim/i }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Claiming as Someone.");
  });

  it("the claim box offers sign-in and sign-up, both coming back to this list", async () => {
    render(<SharedList token="t" list={{ title: "t", ...unnamed, isOwner: false, viewer: guest, items: [item("a", "Kettle")] }} />);
    await userEvent.click(screen.getByRole("button", { name: /claim/i }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth/login?next=%2Fshare%2Ft");
    expect(dialog.getByRole("link", { name: "create an account" })).toHaveAttribute("href", "/auth/sign-up?next=%2Fshare%2Ft");
  });

  it("lets a friend claim and shows who claimed what", () => {
    render(
      <SharedList
        token="t"
        list={{
          title: "My list",
          cardEnabled: true,
          ownerName: "Sam",
          linkedPerson: null,
          isOwner: false,
          viewer: guest,
          items: [item("a", "Board game"), item("b", "Speaker", { name: "Alex", mine: false })],
        }}
      />,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Sam's list" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Claim Board game" })).toBeInTheDocument();
    expect(screen.getByText("Claimed by Alex")).toBeInTheDocument();
  });

  it("offers a quiet way to find out about GiftsAF, after the gifts (ALL-46)", () => {
    render(
      <SharedList
        token="t"
        list={{ ...unnamed, title: "Sam's list", isOwner: false, viewer: guest, items: [item("a", "Board game")] }}
      />,
    );
    const about = screen.getByRole("link", { name: "What is GiftsAF?" });
    expect(screen.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "/privacy");
    expect(screen.getByRole("link", { name: "Feedback" })).toHaveAttribute("href", "/feedback");
    expect(about).toHaveAttribute("href", "/");
    const claim = screen.getByRole("button", { name: "Claim Board game" });
    expect(claim.compareDocumentPosition(about) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows the owner their list with no claims and nothing to claim", () => {
    render(
      <SharedList
        token="t"
        list={{ ...unnamed, title: "My list", isOwner: true, viewer: guest, items: [item("a", "Board game")] }}
      />,
    );
    expect(
      screen.getByText("This is your list. Claims stay hidden until a week after the occasion, so your gifts stay a surprise."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Claim/ })).not.toBeInTheDocument();
  });

  it("AC-11: shows the Gift Archive at the bottom, with who each gift is from", () => {
    const archived = [
      { label: "Christmas 2026", gifts: [{ id: "z", name: "Wool scarf", priceCents: 3000, imageUrl: null, productUrl: null, from: "Sam" }] },
    ];
    render(<SharedList token="t" list={{ ...unnamed, title: "Mia", isOwner: false, viewer: guest, items: [item("a", "Board game")], archived }} />);
    const claimed = screen.getByRole("region", { name: "Gift Archive" });
    expect(claimed).toHaveTextContent("Christmas 2026");
    expect(claimed).toHaveTextContent("Wool scarf — from Sam");
  });

  it("says so in the dialog when someone else claimed it first", async () => {
    vi.mocked(claimGift).mockResolvedValue({
      ok: false,
      alreadyClaimed: true,
      error: "Someone else just claimed this.",
    });
    render(
      <SharedList
        token="t"
        list={{ ...unnamed, title: "Sam's list", isOwner: false, viewer: guest, items: [item("a", "Board game")] }}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Claim Board game" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText(/Your name/), "Jordan");
    await userEvent.click(within(dialog).getByRole("button", { name: "Claim gift" }));
    expect(await within(dialog).findByText("Someone else just claimed this. Pick another gift.")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Claim gift" })).not.toBeInTheDocument();
  });

  describe("heading (ALL-123)", () => {
    const base = { isOwner: false, cardEnabled: true, viewer: guest, items: [item("a", "Board game")] };
    const heading = () => screen.getByRole("heading", { level: 1 });

    it("names the owner", () => {
      render(<SharedList token="t" list={{ ...base, title: "My list", ownerName: "Sam Lee", linkedPerson: null }} />);
      expect(heading()).toHaveTextContent("Sam Lee's list");
    });

    it("prefers the linked person's name", () => {
      render(
        <SharedList
          token="t"
          list={{ ...base, title: "My list", ownerName: "Sam Lee", linkedPerson: { id: "p", name: "Sammy" } }}
        />,
      );
      expect(heading()).toHaveTextContent("Sammy's list");
    });

    it("says Their list with no name", () => {
      render(<SharedList token="t" list={{ ...base, title: "My list", ownerName: null, linkedPerson: null }} />);
      expect(heading()).toHaveTextContent("Their list");
    });

    it("names nobody with the switch off, not even a linked person (AC-25)", () => {
      render(
        <SharedList
          token="t"
          list={{ ...base, cardEnabled: false, title: "My list", ownerName: "Sam Lee", linkedPerson: { id: "p", name: "Sammy" } }}
        />,
      );
      expect(heading()).toHaveTextContent(/^Their list$/);
    });

    it("still shows the owner their own title with the switch off", () => {
      render(
        <SharedList
          token="t"
          list={{ ...base, cardEnabled: false, isOwner: true, title: "Birthday", ownerName: "Sam Lee", linkedPerson: null }}
        />,
      );
      expect(heading()).toHaveTextContent(/^Birthday$/);
    });

    it("shows the owner their own title", () => {
      render(
        <SharedList token="t" list={{ ...base, isOwner: true, title: "Birthday", ownerName: "Sam Lee", linkedPerson: null }} />,
      );
      expect(heading()).toHaveTextContent("Birthday");
    });

    it.each([
      ["James", "James' list"],
      ["O'Neil", "O'Neil's list"],
    ])("handles apostrophes for %s", (name, expected) => {
      render(<SharedList token="t" list={{ ...base, title: "My list", ownerName: name, linkedPerson: null }} />);
      expect(heading()).toHaveTextContent(expected);
    });

    it("shows a custom title as a smaller line, not the default", () => {
      const { unmount } = render(
        <SharedList token="t" list={{ ...base, title: "Birthday wishes", ownerName: "Sam", linkedPerson: null }} />,
      );
      expect(screen.getByText("Birthday wishes")).toBeInTheDocument();
      unmount();
      render(<SharedList token="t" list={{ ...base, title: "My list", ownerName: "Sam", linkedPerson: null }} />);
      expect(screen.queryByText("My list")).not.toBeInTheDocument();
    });

    it("renders top before the heading when signed in", () => {
      render(
        <SharedList token="t" top={<p>Top card</p>} list={{ ...base, viewer: { signedIn: true, name: "Pat" }, title: "My list", ownerName: "Sam", linkedPerson: null }} />,
      );
      expect(screen.getByText("Top card").compareDocumentPosition(heading()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("puts nav in the top bar", () => {
      render(
        <SharedList
          token="t"
          nav={<span>Nav here</span>}
          list={{ ...base, title: "My list", ownerName: "Sam", linkedPerson: null }}
        />,
      );
      expect(screen.getByText("Nav here")).toBeInTheDocument();
    });
  });
});

describe("the sizes fetch (AC-5, AC-7)", () => {
  const listFor = (isOwner: boolean): SharedListData => ({
    title: "t",
    cardEnabled: true,
    ownerName: "Aaron",
    linkedPerson: null,
    isOwner,
    viewer: guest,
    items: [{ ...item("a", "Sneakers"), productUrl: "https://www.target.com/p/x" }],
  });
  const sizes = [{ kind: "shoe", value: "10.5" }];
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  async function open() {
    await userEvent.click(screen.getByRole("link", { name: /View on/ }));
  }

  it("fetches once per visit and the box shows the result", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => sizes });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { rerender } = render(<SharedList token="tok" list={listFor(false)} />);
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      expect(fetchMock.mock.calls[0][0]).toBe("/share/tok/sizes");
      await settle();
      rerender(<SharedList token="tok" list={{ ...listFor(false) }} />);
      await settle();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await open();
      expect(await screen.findByText("Aaron's sizes")).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("doesn't fetch on the viewer's own list", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    try {
      render(<SharedList token="tok" list={listFor(true)} />);
      await settle();
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows no panel and no error when the fetch fails", async () => {
    for (const fetchMock of [
      vi.fn().mockRejectedValue(new Error("offline")),
      vi.fn().mockResolvedValue({ ok: false, json: async () => sizes }),
    ]) {
      vi.stubGlobal("fetch", fetchMock);
      try {
        const { unmount } = render(<SharedList token="tok" list={listFor(false)} />);
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
        await settle();
        await open();
        expect(screen.queryByText(/sizes/)).toBeNull();
        expect(screen.queryByRole("alert")).toBeNull();
        unmount();
      } finally {
        vi.unstubAllGlobals();
      }
    }
  });
});

describe("+ My list", () => {
  const member: SharedListData["viewer"] = { signedIn: true, name: "Sam" };
  const listFor = (viewer: SharedListData["viewer"], isOwner = false): SharedListData => ({
    title: "t",
    ...unnamed,
    isOwner,
    viewer,
    items: [item("a", "Kettle")],
  });

  it("is hidden from the list's owner", () => {
    render(<SharedList token="t" list={listFor(member, true)} addToMine={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /to my list/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /to my list/ })).toBeNull();
  });

  it("the first time, explains it isn't claiming, and Cancel adds nothing", async () => {
    localStorage.clear();
    const addToMine = vi.fn().mockResolvedValue({ ok: true });
    render(<SharedList token="t" list={listFor(member)} addToMine={addToMine} />);
    await userEvent.click(screen.getByRole("button", { name: "Add Kettle to my list" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(/doesn.t claim or buy it/)).toBeTruthy();
    expect(dialog.getByText(/tap/).textContent).toContain("Claim");
    await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(addToMine).not.toHaveBeenCalled();
  });

  it("after the explanation is confirmed once, adds straight away", async () => {
    localStorage.clear();
    const addToMine = vi.fn().mockResolvedValue({ ok: true });
    const { unmount } = render(<SharedList token="t" list={listFor(member)} addToMine={addToMine} />);
    await userEvent.click(screen.getByRole("button", { name: "Add Kettle to my list" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Add to my list" }));
    expect(addToMine).toHaveBeenCalledTimes(1);
    unmount();
    render(<SharedList token="t" list={listFor(member)} addToMine={addToMine} />);
    await userEvent.click(screen.getByRole("button", { name: "Add Kettle to my list" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(addToMine).toHaveBeenCalledTimes(2);
  });

  it("signed out, explains, then leads to sign-up and back here with the gift to add", async () => {
    localStorage.clear();
    render(<SharedList token="t" list={listFor(guest)} addToMine={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Add Kettle to my list" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Sign up and add it" }));
    expect(router.push).toHaveBeenCalledWith(`/auth/sign-up?next=${encodeURIComponent("/share/t?add=a")}`);
  });

  it("signed in, adds the gift and then says it's on your list", async () => {
    localStorage.setItem("giftsaf:add-to-mine-explained", "1");
    const addToMine = vi.fn().mockResolvedValue({ ok: true });
    render(<SharedList token="t" list={listFor(member)} addToMine={addToMine} />);
    await userEvent.click(screen.getByRole("button", { name: "Add Kettle to my list" }));
    expect(addToMine).toHaveBeenCalledWith("t", "a");
    expect(screen.getByText("On your list ✓")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Add Kettle to my list" })).toBeNull();
    expect(screen.getByText(/Added to your list/)).toBeTruthy();
  });

  it("shows the error when the add fails, and keeps the button", async () => {
    localStorage.setItem("giftsaf:add-to-mine-explained", "1");
    const addToMine = vi.fn().mockResolvedValue({ ok: false, error: "Your list is full. Remove a gift to add this one." });
    render(<SharedList token="t" list={listFor(member)} addToMine={addToMine} />);
    await userEvent.click(screen.getByRole("button", { name: "Add Kettle to my list" }));
    expect(screen.getByRole("alert").textContent).toContain("Your list is full");
    expect(screen.getByRole("button", { name: "Add Kettle to my list" })).toBeTruthy();
  });

  it("back from signing in with ?add=, adds that gift once and drops the param", async () => {
    window.history.replaceState(null, "", "/share/t?add=a");
    try {
      const addToMine = vi.fn().mockResolvedValue({ ok: true });
      render(<SharedList token="t" list={listFor(member)} addToMine={addToMine} />);
      expect(await screen.findByText("On your list ✓")).toBeTruthy();
      expect(addToMine).toHaveBeenCalledTimes(1);
      expect(router.replace).toHaveBeenCalledWith("/share/t", { scroll: false });
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });
});

// Buy on a shared list (ALL-196): the page decides who sees Buy and what's ordered, and fills the
// Buy view; this list only shows them (T19: no concierge here).
describe("Buy and Ordered (ALL-196)", () => {
  const member: SharedListData["viewer"] = { signedIn: true, name: "Aaron" };
  const list = (o: Partial<SharedListData> = {}): SharedListData => ({
    title: "t",
    ...unnamed,
    isOwner: false,
    viewer: member,
    items: [
      item("a", "Kettle"),
      item("b", "Socks", { name: "Sam", mine: false }),
      item("c", "Mug", { name: "Aaron", mine: true }),
      item("d", "Pan", { name: "Aaron", mine: true }),
    ],
    ...o,
  });
  // The share page offers Buy through the slot (lib/list-buy-slot.tsx).
  const withBuy = (ui: React.ReactElement, slot: Partial<ListBuySlot>) => (
    <ListBuySlotContext.Provider value={{ ids: [], pendingId: null, onBuy: vi.fn(), ordered: [], overlay: null, notice: null, ...slot }}>{ui}</ListBuySlotContext.Provider>
  );

  it("AC-1: Buy beside Claim on the gifts it's offered for, and beside Unclaim on the viewer's own claim", async () => {
    const onBuy = vi.fn();
    render(withBuy(<SharedList token="t" list={list()} />, { ids: ["a", "c"], onBuy }));
    expect(screen.getByRole("button", { name: "Claim Kettle" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Buy Kettle" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Unclaim Mug" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Buy Mug" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Buy Socks" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Buy Pan" })).toBeNull();
    // A button that runs the page's action, never a link a prefetch could load (T80).
    expect(screen.queryByRole("link", { name: /Buy/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Buy Kettle" }));
    expect(onBuy).toHaveBeenCalledWith("a", expect.any(Function));
  });

  it("says Checking… on the gift whose price is being checked", () => {
    render(withBuy(<SharedList token="t" list={list()} />, { ids: ["a"], pendingId: "a" }));
    expect(screen.getByRole("button", { name: "Buy Kettle" })).toHaveTextContent("Checking…");
    expect(screen.getByRole("button", { name: "Buy Kettle" })).toBeDisabled();
  });

  it("AC-2: no Buy without the page's offer", () => {
    render(<SharedList token="t" list={list()} />);
    expect(screen.queryByRole("button", { name: /^Buy / })).toBeNull();
  });

  it("the owner never sees Buy, even if offered", () => {
    render(withBuy(<SharedList token="t" list={list({ isOwner: true, items: [item("a", "Kettle")] })} />, { ids: ["a"] }));
    expect(screen.queryByRole("button", { name: "Buy Kettle" })).toBeNull();
  });

  it("AC-14a: a gift on the viewer's order reads Claimed by you · Ordered, with no Unclaim", () => {
    render(<SharedList token="t" list={list()} ordered={["d"]} />);
    expect(screen.getByText("Claimed by you · Ordered")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Unclaim Pan" })).toBeNull();
    expect(screen.getByRole("button", { name: "Unclaim Mug" })).toBeVisible();
  });

  it("the Buy view shows in place of the list, under the same top bar", () => {
    render(withBuy(<SharedList token="t" list={list()} nav={<span>nav</span>} />, { overlay: <p>Buy this for Jennifer?</p> }));
    expect(screen.getByText("Buy this for Jennifer?")).toBeVisible();
    expect(screen.getByText("nav")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Claim Kettle" })).toBeNull();
  });

  describe("the Going to buy it? box (ALL-207 AC-4)", () => {
    const url = "https://www.amazon.com/dp/B0TEST";
    const boxList = () => list({ items: [{ ...item("a", "Kettle"), productUrl: url }, { ...item("e", "Bowl"), productUrl: url }] });
    const openBox = (name: string) =>
      userEvent.click(within(screen.getByRole("heading", { level: 3, name }).closest("article") as HTMLElement).getByRole("link", { name: /View on/ }));

    it("shows Buy first when the gift's row has Buy, then the store link", async () => {
      render(withBuy(<SharedList token="t" list={boxList()} />, { ids: ["a"] }));
      await openBox("Kettle");
      const dialog = within(screen.getByRole("dialog"));
      const buy = dialog.getByRole("button", { name: "Buy Kettle" });
      const store = dialog.getByRole("link", { name: /^Open on Amazon\s*\(opens in a new tab\)$/ });
      expect(buy).toBeVisible();
      expect(store).toHaveAttribute("href", url);
      expect(buy.compareDocumentPosition(store) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      // A button, never a link a prefetch could load (T80).
      expect(dialog.queryByRole("link", { name: /^Buy/ })).toBeNull();
      // The line names both ways to buy it.
      expect(dialog.getByText(/^Buy it through/)).toHaveTextContent("Buy it through GiftsAF, or on Amazon and claim it here so nobody else buys it too.");
      expect(dialog.queryByText(/come back and claim it/)).toBeNull();
    });

    it("Buy closes the box and runs the row's Buy, from the box", async () => {
      const onBuy = vi.fn();
      render(withBuy(<SharedList token="t" list={boxList()} />, { ids: ["a"], onBuy }));
      await openBox("Kettle");
      await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Buy Kettle" }));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(onBuy).toHaveBeenCalledWith("a", expect.any(Function), "box");
    });

    it("no Buy in the box for a gift whose row has none", async () => {
      render(withBuy(<SharedList token="t" list={boxList()} />, { ids: ["a"] }));
      await openBox("Bowl");
      expect(within(screen.getByRole("dialog")).getByRole("heading", { name: "Going to buy it?" })).toBeVisible();
      expect(within(screen.getByRole("dialog")).queryByRole("button", { name: /^Buy/ })).toBeNull();
    });

    it("no Buy in the box without the page's offer", async () => {
      render(<SharedList token="t" list={boxList()} />);
      await openBox("Kettle");
      expect(within(screen.getByRole("dialog")).getByRole("heading", { name: "Going to buy it?" })).toBeVisible();
      expect(within(screen.getByRole("dialog")).queryByRole("button", { name: /^Buy/ })).toBeNull();
      // Without Buy, the line is about the store only, as before.
      expect(within(screen.getByRole("dialog")).getByText("If you buy Kettle, come back and claim it, so nobody else buys it too.")).toBeVisible();
      expect(within(screen.getByRole("dialog")).queryByText(/through GiftsAF/)).toBeNull();
    });

    it("Buy in the box waits while another gift's price is being checked", async () => {
      render(withBuy(<SharedList token="t" list={boxList()} />, { ids: ["a", "e"], pendingId: "e" }));
      await openBox("Kettle");
      expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Buy Kettle" })).toBeDisabled();
    });
  });

  describe("favorites and sorting (ALL-190)", () => {
    const member = { signedIn: true, name: "Pat" };
    const priced = (id: string, name: string, priceCents: number, favorite = false, claim: GiftClaim | null = null) => ({
      ...item(id, name, claim),
      priceCents,
      favorite,
    });
    // In the list's own order: Kettle $20, Socks $5 ★, Lamp $20, Drone $50 ★ claimed by Sam, Mug $1.
    const gifts = () => [
      priced("a", "Kettle", 2000),
      priced("b", "Socks", 500, true),
      priced("c", "Lamp", 2000),
      priced("d", "Drone", 5000, true, { name: "Sam", mine: false }),
      priced("e", "Mug", 100),
    ];
    const listFor = (viewer: SharedListData["viewer"] = member, isOwner = false, items = gifts()): SharedListData => ({
      title: "t",
      ...unnamed,
      isOwner,
      viewer,
      items,
    });
    const names = () => screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    const sortBy = (label: string) => userEvent.selectOptions(screen.getByLabelText("Sort"), label);

    it("AC-6, AC-8, AC-11: starts on Default, favorites first, claimed last, signed in or out", () => {
      for (const viewer of [guest, member]) {
        const view = render(<SharedList token="t" list={listFor(viewer)} />);
        expect(screen.getByLabelText("Sort")).toHaveValue("default");
        expect(names()).toEqual(["Socks", "Kettle", "Lamp", "Mug", "Drone"]);
        expect(screen.getAllByRole("img", { name: "Favorite" })).toHaveLength(2);
        expect(screen.queryByRole("button", { name: /favorite/i })).not.toBeInTheDocument();
        view.unmount();
      }
    });

    it("AC-7, AC-8: sorts by price both ways, claimed gifts still last", async () => {
      render(<SharedList token="t" list={listFor()} />);
      await sortBy("Price: low to high");
      expect(names()).toEqual(["Mug", "Socks", "Kettle", "Lamp", "Drone"]);
      await sortBy("Price: high to low");
      expect(names()).toEqual(["Kettle", "Lamp", "Socks", "Mug", "Drone"]);
      await sortBy("Default");
      expect(names()).toEqual(["Socks", "Kettle", "Lamp", "Mug", "Drone"]);
    });

    it("AC-8: a gift just bought, before its claim arrives, sits with the claimed gifts", () => {
      render(<SharedList token="t" list={listFor()} ordered={["a"]} />);
      expect(names()).toEqual(["Socks", "Lamp", "Mug", "Drone", "Kettle"]);
    });

    it("AC-10: the owner's order is the same whatever is claimed", () => {
      const unclaimed = gifts().map((g) => ({ ...g, claim: null }));
      const view = render(<SharedList token="t" list={listFor(member, true, unclaimed)} />);
      const before = names();
      view.unmount();
      render(<SharedList token="t" list={listFor(member, true, gifts())} />);
      expect(names()).toEqual(before);
      expect(before).toEqual(["Socks", "Drone", "Kettle", "Lamp", "Mug"]);
    });

    it("AC-9: claiming moves a gift to the claimed group, and un-claiming brings it back and says so", async () => {
      vi.mocked(claimGift).mockResolvedValue({ ok: true, claim: { name: "Pat", mine: true } });
      vi.mocked(unclaimGift).mockResolvedValue({ ok: true });
      render(<SharedList token="t" list={listFor()} />);
      await userEvent.click(screen.getByRole("button", { name: "Claim Kettle" }));
      await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Claim gift" }));
      await vi.waitFor(() => expect(names()).toEqual(["Socks", "Lamp", "Mug", "Drone", "Kettle"]));
      await userEvent.click(screen.getByRole("button", { name: "Unclaim Kettle" }));
      await vi.waitFor(() => expect(names()).toEqual(["Socks", "Kettle", "Lamp", "Mug", "Drone"]));
      expect(screen.getByText("You unclaimed Kettle. It's back with the unclaimed gifts.")).toBeInTheDocument();
    });

    it("AC-9: keyboard focus follows the gift when claiming or un-claiming moves it", async () => {
      vi.mocked(claimGift).mockResolvedValue({ ok: true, claim: { name: "Pat", mine: true } });
      vi.mocked(unclaimGift).mockResolvedValue({ ok: true });
      render(<SharedList token="t" list={listFor()} />);
      await userEvent.click(screen.getByRole("button", { name: "Claim Kettle" }));
      await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Claim gift" }));
      await vi.waitFor(() => expect(screen.getByRole("button", { name: "Unclaim Kettle" })).toHaveFocus());
      await userEvent.click(screen.getByRole("button", { name: "Unclaim Kettle" }));
      await vi.waitFor(() => expect(screen.getByRole("button", { name: "Claim Kettle" })).toHaveFocus());
    });
  });
});

describe("claimed gifts (ALL-201)", () => {
  const url = "https://www.amazon.com/dp/B0TEST";
  const linked = (id: string, name: string, claim: GiftClaim | null = null): SharedGift => ({ ...item(id, name, claim), productUrl: url });
  const listFor = (items: SharedGift[], isOwner = false): SharedListData => ({ title: "t", ...unnamed, isOwner, viewer: guest, items });
  const card = (name: string) => screen.getByRole("heading", { level: 3, name }).closest("article") as HTMLElement;

  it("AC-1: a gift someone else claimed warns before the store, naming them, with a real link and Cancel", async () => {
    render(<SharedList token="t" list={listFor([linked("a", "Drone", { name: "Sam", mine: false })])} />);
    await userEvent.click(screen.getByRole("link", { name: /View on/ }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("heading", { name: "Already claimed" })).toBeVisible();
    expect(dialog.getByText("Sam", { selector: "strong" })).toBeVisible();
    expect(dialog.getByText(/This gift was claimed by/)).toHaveTextContent("This gift was claimed by Sam, so if you buy it too, there’ll be two.");
    const open = dialog.getByRole("link", { name: /Open on Amazon anyway/ });
    expect(open).toHaveAttribute("href", url);
    expect(open).toHaveAttribute("target", "_blank");
    await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("AC-2: a gift the viewer claimed opens the store with no box", async () => {
    const opened = vi.spyOn(window, "open").mockReturnValue(null);
    try {
      render(<SharedList token="t" list={listFor([linked("a", "Drone", { name: "Pat", mine: true })])} />);
      await userEvent.click(screen.getByRole("link", { name: /View on/ }));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(opened).toHaveBeenCalledWith(url, "_blank", "noopener,noreferrer");
    } finally {
      opened.mockRestore();
    }
  });

  it("AC-3: an unclaimed gift still asks Going to buy it?", async () => {
    render(<SharedList token="t" list={listFor([linked("a", "Drone")])} />);
    await userEvent.click(screen.getByRole("link", { name: /View on/ }));
    expect(within(screen.getByRole("dialog")).getByRole("heading", { name: "Going to buy it?" })).toBeVisible();
  });

  it("AC-4: covers a claimed gift's photo with Claimed, or Claimed by you, and leaves unclaimed ones bare", () => {
    render(
      <SharedList
        token="t"
        list={listFor([linked("a", "Kettle"), linked("b", "Drone", { name: "Sam", mine: false }), linked("c", "Mug", { name: "Pat", mine: true })])}
      />,
    );
    expect(within(card("Drone")).getByTestId("claimed-overlay")).toHaveTextContent(/^Claimed$/);
    expect(within(card("Mug")).getByTestId("claimed-overlay")).toHaveTextContent(/^Claimed by you$/);
    expect(within(card("Kettle")).queryByTestId("claimed-overlay")).toBeNull();
  });

  it("AC-1: the warning starts keyboard focus on Cancel, not on going ahead", async () => {
    render(<SharedList token="t" list={listFor([linked("a", "Drone", { name: "Sam", mine: false })])} />);
    await userEvent.click(screen.getByRole("link", { name: /View on/ }));
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" })).toHaveFocus();
  });

  it("AC-2, AC-4: a gift the viewer just bought, before its claim arrives, reads Claimed by you and opens with no box", async () => {
    const opened = vi.spyOn(window, "open").mockReturnValue(null);
    try {
      render(<SharedList token="t" list={listFor([linked("a", "Drone")])} ordered={["a"]} />);
      expect(within(card("Drone")).getByTestId("claimed-overlay")).toHaveTextContent(/^Claimed by you$/);
      await userEvent.click(screen.getByRole("link", { name: /View on/ }));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(opened).toHaveBeenCalledWith(url, "_blank", "noopener,noreferrer");
    } finally {
      opened.mockRestore();
    }
  });

  it("AC-4: un-claiming takes the overlay off without a reload", async () => {
    vi.mocked(unclaimGift).mockResolvedValue({ ok: true });
    render(<SharedList token="t" list={listFor([linked("a", "Drone", { name: "Pat", mine: true })])} />);
    expect(within(card("Drone")).getByTestId("claimed-overlay")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Unclaim Drone" }));
    expect(within(card("Drone")).queryByTestId("claimed-overlay")).toBeNull();
  });

  it("AC-5: the owner sees no overlay and no warning, even on a claimed or ordered gift", async () => {
    render(
      <SharedList
        token="t"
        list={listFor([linked("a", "Drone", { name: "Sam", mine: false }), linked("b", "Mug")], true)}
        ordered={["b"]}
      />,
    );
    expect(screen.queryByTestId("claimed-overlay")).toBeNull();
    expect(screen.queryByText(/Claimed/)).toBeNull();
    const links = screen.getAllByRole("link", { name: /View on/ });
    for (const link of links) {
      expect(link).toHaveAttribute("href", url);
      // A plain link: nothing intercepts it to show a box first.
      expect(fireEvent.click(link)).toBe(true);
    }
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
