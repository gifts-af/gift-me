import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IDEA_RUN_OFF, ideaRunNotice } from "@gifts-af/core";
import type { IdeaRunOffer, OnDemandRun, ShownIdea } from "@/modules/concierge";
import { ListBuySlotContext, type ListBuySlot } from "@/lib/list-buy-slot";
import { IdeasScreen } from "../ideas/ideas-screen";
import { IDEA_MESSAGES, NO_FACTS } from "../ideas/messages";

// The Gift ideas screen (ALL-27) and Save on an idea (ALL-128). The actions are faked here; the
// real ones run in e2e/suggest-ideas.spec.ts against the fake Gateway and fake Zinc.

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

type Result = { ok: true } | { ok: false; error: string };
type SaveResult = { ok: true } | { ok: false; error: string };

const VISE: ShownIdea = {
  id: "i1",
  title: "Rotary fly-tying vise",
  retailer: "amazon",
  productUrl: "https://www.amazon.com/dp/B0FAKEVISE",
  imageUrl: "https://m.media-amazon.com/images/I/vise.jpg",
  retailerProductId: "B0FAKEVISE",
  sellerName: "Amazon.com",
  priceCents: 4299,
  totalCents: 4754,
  arriveBy: "2026-12-04",
  orderedOn: "2026-11-28",
  reason: "They want a new vise.",
  overBudget: false,
  source: "generated",
  listItemId: null,
};
const OFFER: IdeaRunOffer = { kind: "ready", estimateCents: 40, maxCents: 100 };

function setup({
  ideas = [VISE],
  offer = OFFER,
  action = vi.fn(async (...a: [string]): Promise<Result> => (void a, { ok: true })),
  saved = [] as string[],
  saveAction = vi.fn(async (...a: [string, string]): Promise<SaveResult> => (void a, { ok: true })),
  slot = null as ListBuySlot | null,
  run = null as OnDemandRun,
} = {}) {
  const view = render(
    <ListBuySlotContext.Provider value={slot}>
      <IdeasScreen
        personId="p1"
        personName="Dad"
        offer={offer}
        ideas={ideas}
        action={action}
        savedProductIds={saved}
        saveAction={saveAction}
        run={run}
        pollMs={5000}
        header={<h1>Gift ideas for Dad</h1>}
      />
    </ListBuySlotContext.Provider>,
  );
  return { action, saveAction, view };
}

const suggest = () => screen.getByRole("button", { name: "Suggest ideas for Dad" });

describe("IdeasScreen", () => {
  it("shows the item's own price, as saved gifts do, then the whole cost", () => {
    setup();
    expect(screen.getByText("$42.99 · Amazon")).toBeInTheDocument();
    expect(screen.getByText("About $47.54 with shipping, tax and fee")).toBeInTheDocument();
  });

  it("shows the button and money notice with the offer", () => {
    setup();
    expect(suggest()).toBeEnabled();
    expect(screen.getByRole("note")).toHaveTextContent(ideaRunNotice(40, 100));
    expect(screen.queryByText(IDEA_RUN_OFF)).toBeNull();
  });

  it("says suggestions are switched off, with no button, while the engine is off", () => {
    setup({ offer: { kind: "off" } });
    expect(screen.getByText("Suggestions are switched off right now.")).toBeInTheDocument();
    expect(screen.queryByText(IDEA_RUN_OFF)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Suggest/ })).toBeNull();
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("says ideas aren't on the account, with no button, for a buyer without paid features", () => {
    setup({ offer: { kind: "not_paid" } });
    expect(screen.getByText(IDEA_RUN_OFF)).toBeInTheDocument();
    expect(screen.queryByText("Suggestions are switched off right now.")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Suggest/ })).toBeNull();
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("AC-4: a buyer who could add a card sees the Add a card prompt in place of the line, with no Suggest", () => {
    render(
      <IdeasScreen
        personId="p1"
        personName="Dad"
        offer={{ kind: "not_paid" }}
        ideas={[]}
        action={async () => ({ ok: true })}
        savedProductIds={[]}
        saveAction={async () => ({ ok: true })}
        run={null}
        pollMs={5000}
        addCard={<p>The prompt</p>}
      />,
    );
    expect(screen.getByText("The prompt")).toBeInTheDocument();
    expect(screen.queryByText(IDEA_RUN_OFF)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Suggest/ })).toBeNull();
  });

  it("disables the button while running", async () => {
    let finish: (r: Result) => void = () => {};
    const action = vi.fn((...a: [string]) => (void a, new Promise<Result>((done) => (finish = done))));
    setup({ action });
    await userEvent.click(suggest());
    expect(action).toHaveBeenCalledWith("p1");
    await waitFor(() => expect(suggest()).toBeDisabled());
    finish({ ok: true });
    await waitFor(() => expect(suggest()).toBeEnabled());
    expect(action).toHaveBeenCalledTimes(1);
  });

  it("shows each error message", async () => {
    for (const error of [...Object.values(IDEA_MESSAGES), IDEA_RUN_OFF]) {
      const { unmount } = render(
        <IdeasScreen
          personId="p1"
          personName="Dad"
          offer={OFFER}
          ideas={[]}
          action={async () => ({ ok: false, error })}
          savedProductIds={[]}
          saveAction={async () => ({ ok: true })}
          run={null}
          pollMs={5000}
        />,
      );
      await userEvent.click(suggest());
      expect(await screen.findByRole("alert")).toHaveTextContent(error);
      expect(screen.queryByRole("link", { name: /questions/i })).toBeNull();
      unmount();
    }
    // No facts yet: the message, with the way to add some (What we know, ALL-186).
    setup({ action: vi.fn(async (): Promise<Result> => ({ ok: false, error: NO_FACTS })) });
    await userEvent.click(suggest());
    expect(await screen.findByRole("alert")).toHaveTextContent(NO_FACTS);
    expect(screen.getByRole("link", { name: "Add something" })).toHaveAttribute("href", "/people/p1/know");
  });

  describe("a run going on in the background", () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      refresh.mockClear();
    });
    afterEach(() => vi.useRealTimers());

    it("AC-3: says ideas are being found and that the buyer can leave, with Suggest off", () => {
      setup({ run: { running: true } });
      expect(screen.getByRole("status")).toHaveTextContent("Finding ideas for Dad. This can take a minute or two. You can leave this page; they'll be here when you come back.");
      expect(suggest()).toBeDisabled();
      // The last run's ideas stay until the new ones replace them.
      expect(screen.getByText(VISE.title)).toBeInTheDocument();
    });

    it("AC-3: checks back every pollMs while it runs, and stops once it has ended", () => {
      const { view } = setup({ run: { running: true } });
      act(() => vi.advanceTimersByTime(5000));
      expect(refresh).toHaveBeenCalledTimes(1);
      act(() => vi.advanceTimersByTime(10000));
      expect(refresh).toHaveBeenCalledTimes(3);
      view.rerender(
        <IdeasScreen personId="p1" personName="Dad" offer={OFFER} ideas={[VISE]} action={vi.fn()} savedProductIds={[]} saveAction={vi.fn()} run={{ running: false, outcome: "saved" }} pollMs={5000} />,
      );
      act(() => vi.advanceTimersByTime(20000));
      expect(refresh).toHaveBeenCalledTimes(3);
      expect(screen.queryByRole("status")).toBeNull();
      expect(suggest()).toBeEnabled();
    });

    it("shows no 'No ideas yet' while the first run goes on", () => {
      setup({ ideas: [], run: { running: true } });
      expect(screen.queryByText("No ideas yet.")).toBeNull();
    });

    it("doesn't check back under the Buy page, nor without the button", () => {
      setup({ run: { running: true }, slot: { ids: [], pendingId: null, onBuy: vi.fn(), ordered: [], overlay: <p>Buy page</p>, notice: null } });
      act(() => vi.advanceTimersByTime(20000));
      setup({ run: { running: true }, offer: { kind: "off" } });
      act(() => vi.advanceTimersByTime(20000));
      expect(refresh).not.toHaveBeenCalled();
    });

    it("never checks back with no run going on", () => {
      setup({ run: { running: false, outcome: "saved" } });
      act(() => vi.advanceTimersByTime(20000));
      expect(refresh).not.toHaveBeenCalled();
    });
  });

  it.each([
    ["none", IDEA_MESSAGES.none],
    ["failed", IDEA_MESSAGES.failed],
  ] as const)("AC-4: a last run that ended %s says so, as a tap used to", (outcome, message) => {
    setup({ run: { running: false, outcome } });
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(suggest()).toBeEnabled();
  });

  it("a last run that saved ideas, or no run yet, says nothing", () => {
    setup({ run: { running: false, outcome: "saved" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows each idea: title, store, price, full cost, arrival and reason, keeping its product id", () => {
    setup();
    const item = screen.getByRole("listitem");
    expect(item).toHaveTextContent("Rotary fly-tying vise");
    expect(item).toHaveTextContent("$42.99 · Amazon");
    expect(item).toHaveTextContent("About $47.54");
    // The run's date, not "today": the idea can be days old (T120).
    expect(item).toHaveTextContent("Arrives by Fri, Dec 4 if ordered Sat, Nov 28");
    expect(item).toHaveTextContent("They want a new vise.");
    expect(item).toHaveAttribute("data-retailer-product-id", "B0FAKEVISE");
    expect(item).not.toHaveTextContent("Over budget");
  });

  it("labels the over-budget idea", () => {
    setup({ ideas: [VISE, { ...VISE, id: "i2", title: "Fly line", retailerProductId: "B0FAKELINE", overBudget: true }] });
    const [within, over] = screen.getAllByRole("listitem");
    expect(within).not.toHaveTextContent("Over budget");
    expect(over).toHaveTextContent("Over budget");
  });

  it("no arrival date without an occasion", () => {
    setup({ ideas: [{ ...VISE, arriveBy: null }] });
    expect(screen.getByRole("listitem")).not.toHaveTextContent("Arrives by");
  });
});

describe("Save on an idea (ALL-128)", () => {
  const save = () => screen.getByRole("button", { name: "Save Rotary fly-tying vise" });

  it("saves the idea by its id and then shows it as saved", async () => {
    const { saveAction } = setup();
    await userEvent.click(save());
    expect(saveAction).toHaveBeenCalledWith("p1", "i1");
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save Rotary fly-tying vise" })).toBeNull();
  });

  it("shows Saved, with no button, for a product already in saved gifts", () => {
    setup({ saved: ["B0FAKEVISE"] });
    expect(screen.getByText("Saved")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Save / })).toBeNull();
  });

  it("can't be tapped twice while saving", async () => {
    let finish: (r: SaveResult) => void = () => {};
    const saveAction = vi.fn((...a: [string, string]) => (void a, new Promise<SaveResult>((done) => (finish = done))));
    setup({ saveAction });
    await userEvent.click(save());
    await waitFor(() => expect(save()).toBeDisabled());
    await userEvent.click(save());
    expect(saveAction).toHaveBeenCalledTimes(1);
    finish({ ok: true });
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  it("shows the error under the idea and keeps the button", async () => {
    setup({ saveAction: vi.fn(async () => ({ ok: false as const, error: "This idea was replaced. Refresh to see the new ones." })) });
    await userEvent.click(save());
    expect(await screen.findByRole("alert")).toHaveTextContent("This idea was replaced. Refresh to see the new ones.");
    expect(save()).toBeEnabled();
  });

  it("still offers Save while suggestions are switched off", () => {
    setup({ offer: { kind: "off" } });
    expect(save()).toBeEnabled();
  });

  it("offers no Save for an idea with no product id", () => {
    setup({ ideas: [{ ...VISE, retailerProductId: null }] });
    expect(screen.queryByRole("button", { name: /^Save / })).toBeNull();
  });

  it("shows each idea's photo with no referrer, or the gift icon without one (ALL-29 AC-17)", () => {
    setup({ ideas: [VISE, { ...VISE, id: "i2", title: "Fly box", imageUrl: null, retailerProductId: "B0BOX" }] });
    const photo = screen.getByRole("img", { name: VISE.title });
    expect(photo.tagName).toBe("IMG");
    expect(photo).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(screen.getByRole("img", { name: "Fly box" }).tagName).not.toBe("IMG");
  });
});

// Buy on a list gift among the ideas (AC-6), through the Buy sheet's slot (lib/list-buy-slot.tsx).
// The page decides which gifts show Buy (ideas-buy-gate.test.ts); the sheet and its Buy page are
// tested in app/_buy/__tests__/sheet.test.tsx.
describe("IdeasScreen Buy", () => {
  const LIST_IDEA: ShownIdea = { ...VISE, id: "i-list", title: "Cake tester", retailerProductId: "B0CAKE", source: "list", listItemId: "item-1" };
  const slot = (o: Partial<ListBuySlot> = {}): ListBuySlot => ({ ids: ["item-1"], pendingId: null, onBuy: vi.fn(), ordered: [], overlay: null, notice: null, ...o });
  const buy = (name: string) => screen.queryByRole("button", { name: `Buy ${name}` });

  it("AC-6: Buy on a list gift the page lists, beside Save; none on an AI idea the page doesn't list", () => {
    setup({ ideas: [VISE, LIST_IDEA], slot: slot() });
    expect(buy("Cake tester")).toHaveTextContent("Buy");
    expect(screen.getByRole("button", { name: "Save Cake tester" })).toBeInTheDocument();
    expect(buy(VISE.title)).toBeNull();
  });

  it("AC-7: Buy on an AI idea the page lists, by the idea's own id, as the primary button above Save", async () => {
    const s = slot({ ids: ["i1"] });
    setup({ ideas: [VISE], slot: s });
    const b = buy(VISE.title)!;
    expect(b).toHaveTextContent("Buy");
    // The primary (filled teal) button, not an outline one: it must look tappable.
    expect(b.className).toContain("bg-primary");
    expect(screen.getByRole("button", { name: `Save ${VISE.title}` }).className).not.toContain("bg-primary");
    await userEvent.click(b);
    expect(s.onBuy).toHaveBeenCalledWith("i1");
  });

  it("AC-10: an AI idea whose product is on one of the buyer's orders reads Ordered, with no Buy", () => {
    setup({ ideas: [VISE], slot: slot({ ids: [], ordered: ["i1"] }) });
    expect(buy(VISE.title)).toBeNull();
    expect(screen.getByText("Ordered")).toBeInTheDocument();
  });

  it("a list gift's Buy never uses the idea's own id", () => {
    setup({ ideas: [LIST_IDEA], slot: slot({ ids: ["i-list"] }) });
    expect(buy("Cake tester")).toBeNull();
  });

  it("no Buy on a list gift the page doesn't list", () => {
    setup({ ideas: [LIST_IDEA], slot: slot({ ids: [] }) });
    expect(buy("Cake tester")).toBeNull();
  });

  it("no Buy without the Buy sheet (a buyer who can't buy)", () => {
    setup({ ideas: [LIST_IDEA] });
    expect(buy("Cake tester")).toBeNull();
  });

  it("tapping Buy asks the sheet for the list gift, not the idea", async () => {
    const s = slot();
    setup({ ideas: [LIST_IDEA], slot: s });
    await userEvent.click(buy("Cake tester")!);
    expect(s.onBuy).toHaveBeenCalledWith("item-1");
  });

  it("reads Checking while its price is checked, and every Buy waits", () => {
    const other: ShownIdea = { ...LIST_IDEA, id: "i-2", title: "Whisk", listItemId: "item-2" };
    setup({ ideas: [LIST_IDEA, other], slot: slot({ ids: ["item-1", "item-2"], pendingId: "item-1" }) });
    expect(buy("Cake tester")).toHaveTextContent("Checking…");
    expect(buy("Cake tester")).toBeDisabled();
    expect(buy("Whisk")).toBeDisabled();
  });

  it("AC-10: a list gift on one of the buyer's orders reads Ordered, with no Buy", () => {
    setup({ ideas: [LIST_IDEA], slot: slot({ ids: [], ordered: ["item-1"] }) });
    expect(buy("Cake tester")).toBeNull();
    expect(screen.getByText("Ordered")).toBeInTheDocument();
  });

  it("shows the Buy page in place of the screen, its header included", () => {
    setup({ ideas: [LIST_IDEA], slot: slot({ overlay: <p>The Buy page</p> }) });
    expect(screen.getByText("The Buy page")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Gift ideas for Dad", hidden: true })).not.toBeVisible();
    expect(screen.getByRole("list", { name: "Gift ideas", hidden: true })).not.toBeVisible();
  });

  it("shows the sheet's line after a buy above the ideas", () => {
    setup({ ideas: [LIST_IDEA], slot: slot({ notice: <p>Ordered for Dad&apos;s Christmas.</p> }) });
    expect(screen.getByText("Ordered for Dad's Christmas.")).toBeVisible();
  });
});
