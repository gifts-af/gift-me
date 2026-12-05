import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RoundPageIdea } from "@/modules/concierge";
import { ConfirmScreen, ShipToDialog, type BuyResult, type ConfirmScreenProps } from "../[id]/buy/confirm-screen";
import type { QuoteActionResult } from "../actions";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

// The confirm page (ALL-29 Task 12). The server action is faked here; the real one runs in the
// round journeys (Task 13) against local Supabase, and approveAndBuy in purchase.test.ts.

let n = 0;
function idea(o: Partial<RoundPageIdea> = {}): RoundPageIdea {
  n += 1;
  return {
    id: `i${n}`,
    title: `Idea ${n}`,
    reason: null,
    retailer: "amazon",
    productUrl: `https://www.amazon.com/dp/B0${n}`,
    imageUrl: null,
    source: "generated",
    listItemId: null,
    priceCents: 5000,
    totalCents: 5420,
    overBudget: false,
    rank: n,
    status: "proposed",
    arriveBy: "2026-12-12",
    claimed: false,
    claimedByMe: false,
    noLongerShared: false,
    livePrice: true,
    goodsCents: null,
    ...o,
  };
}

function setup(o: Partial<ConfirmScreenProps> = {}, result: BuyResult = { ok: true, status: "ordered", reason: null }) {
  const buyAction = vi.fn(async (...a: [string, FormData]): Promise<BuyResult> => (void a, result));
  const quoteAction = vi.fn(async (...a: [string, FormData]): Promise<QuoteActionResult> => (void a, { ok: false, error: "not_card" }));
  const props: ConfirmScreenProps = {
    roundId: "r1",
    personName: "Mom",
    ideas: [idea({ title: "LEGO Botanical Orchid" })],
    blocked: null,
    budgetCents: 5500,
    overBudgetPct: 10,
    feeCents: 100,
    neverMoreThanCents: 5600,
    giftMessageMax: 240,
    balanceCents: 12040,
    recipient: { kind: "shared", city: "Portland", state: "OR" },
    buyerAddress: { city: "Columbus", state: "OH" },
    buyerAddressUnread: false,
    buyAction,
    quoteAction,
    ...o,
  };
  render(<ConfirmScreen {...props} />);
  return { buyAction, quoteAction };
}

async function typeNote(text: string) {
  await userEvent.click(screen.getByRole("button", { name: /Gift note/ }));
  await userEvent.type(screen.getByRole("textbox", { name: /Gift note/ }), text);
}

type Typed = { first: string; last: string; line1: string; city: string; state: string; zip: string };
async function fillAddress(dialog: HTMLElement, a: Typed) {
  const w = within(dialog);
  await userEvent.type(w.getByLabelText("First name"), a.first);
  await userEvent.type(w.getByLabelText("Last name"), a.last);
  await userEvent.type(w.getByLabelText("Street address"), a.line1);
  await userEvent.type(w.getByLabelText("City"), a.city);
  await userEvent.selectOptions(w.getByLabelText("State"), a.state);
  await userEvent.type(w.getByLabelText("ZIP code"), a.zip);
  await userEvent.click(w.getByRole("button", { name: "Ship here" }));
}

describe("ConfirmScreen", () => {
  it("the confirm page shows the fee, the total, never more than and the money notice", () => {
    setup();
    expect(screen.getByText("LEGO Botanical Orchid")).toBeInTheDocument();
    expect(screen.getByText(/Amazon · Arrives by/)).toBeInTheDocument();
    const lines = screen.getByRole("list", { name: "What it costs" });
    expect(within(lines).getByText("Price, shipping and tax")).toBeInTheDocument();
    expect(within(lines).getByText("$53.20")).toBeInTheDocument();
    expect(within(lines).getByText("Zinc's order fee")).toBeInTheDocument();
    expect(within(lines).getByText("$1")).toBeInTheDocument();
    expect(within(lines).getByText("About $54.20")).toBeInTheDocument();
    expect(within(lines).getByText("Never more than")).toBeInTheDocument();
    expect(within(lines).getByText("$56")).toBeInTheDocument();
    expect(screen.getByText("Each gift costs its price plus Zinc's $1 order fee, taken from your Zinc balance.")).toBeInTheDocument();
    expect(screen.getByText(/Your Zinc balance: \$120\.40/)).toBeInTheDocument();
    expect(screen.getByText("Mom · Portland, OR")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Buy now · about $54.20" })).toBeInTheDocument();
    expect(screen.getByText(/By buying you agree to our/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
  });

  it("a list gift priced from the list says so (AC-27)", () => {
    setup({ ideas: [idea({ title: "Camp mug", source: "list", listItemId: "li1", livePrice: false, productUrl: "https://www.rei.com/product/1" })] });
    expect(screen.getByText(/Price from their list/)).toBeInTheDocument();
  });

  it("an over-budget link reads Buy anyway and says how far over", async () => {
    const { buyAction } = setup({ budgetCents: 5000 });
    expect(screen.getByText("$4.20 over Mom's $50 budget.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Buy anyway · $54.20" }));
    const form = buyAction.mock.calls[0][1];
    expect(form.get("over")).toBe("1");
    expect(form.get("ideas")).toBe("i" + n);
  });

  it("within the budget the form never says it's over", async () => {
    const { buyAction } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Buy now · about $54.20" }));
    expect(buyAction.mock.calls[0][1].get("over")).toBeNull();
    expect(await screen.findByText("Ordered")).toBeInTheDocument();
    // There is no shipped email, so none is promised.
    expect(screen.getByText("You'll find its delivery updates on the gift's page.")).toBeInTheDocument();
  });

  it("past the most allowed there's no button", () => {
    setup({ budgetCents: 4000, neverMoreThanCents: null });
    expect(screen.getByText("Over the most you allowed ($44)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Buy/ })).toBeNull();
  });

  it("the gift note stops at the setting's length", async () => {
    setup({ giftMessageMax: 10 });
    await userEvent.click(screen.getByRole("button", { name: /Gift note/ }));
    const note = screen.getByRole("textbox", { name: /Gift note/ });
    await userEvent.type(note, "Happy birthday, Mom!");
    expect((note as HTMLTextAreaElement).value).toBe("Happy birt");
  });

  it('a replaced idea shows "These ideas were replaced" and no button', () => {
    setup({ blocked: "These ideas were replaced" });
    expect(screen.getByText("These ideas were replaced")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Buy/ })).toBeNull();
    expect(screen.getByRole("link", { name: "See all ideas" })).toHaveAttribute("href", "/rounds/r1");
  });

  it("a server refusal says what happened in words", async () => {
    setup({}, { ok: false, error: "claimed" });
    await userEvent.click(screen.getByRole("button", { name: "Buy now · about $54.20" }));
    expect(await screen.findByText("Someone else got it")).toBeInTheDocument();
  });

  it("a second tab after the buy says it was ordered already, not replaced", async () => {
    setup({}, { ok: false, error: "already_ordered" });
    await userEvent.click(screen.getByRole("button", { name: "Buy now · about $54.20" }));
    expect(await screen.findByText("Already ordered")).toBeInTheDocument();
    expect(screen.getByText("This gift was ordered already. Nothing more was bought.")).toBeInTheDocument();
    expect(screen.queryByText("These ideas were replaced")).toBeNull();
  });

  it("a hold on the balance says so", async () => {
    setup({}, { ok: true, status: "held", reason: "funds" });
    await userEvent.click(screen.getByRole("button", { name: "Buy now · about $54.20" }));
    expect(await screen.findByText("Waiting on your Zinc balance")).toBeInTheDocument();
  });

  it("the title asks before Buy and stops asking after, for one gift and for several", async () => {
    setup({ ideas: [idea(), idea()], budgetCents: null });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Buy these 2 gifts for Mom?");
    await userEvent.click(screen.getByRole("button", { name: /^Buy anyway|^Buy now/ }));
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("Your gifts for Mom");
  });
  it("the title after one gift", async () => {
    setup();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Buy this for Mom?");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · about $54.20" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Your gift for Mom" })).toBeInTheDocument();
  });

  it("a no_address refusal reopens the dialog on the address form and keeps the note", async () => {
    const { buyAction } = setup({ personName: "Sam", recipient: { kind: "own", city: "Austin", state: "TX" } }, { ok: false, error: "no_address" });
    await typeNote("For the new kitchen");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · about $54.20" }));
    const dialog = await screen.findByRole("dialog", { name: "Where should it go?" });
    expect(within(dialog).getByRole("radio", { name: "Sam's address" })).toBeChecked();
    expect(within(dialog).getByLabelText("Street address")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Add .* address/ })).toBeNull();
    expect(buyAction).toHaveBeenCalledTimes(1);
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("alert")).toHaveTextContent("We need an address");
    expect(screen.getByRole("textbox", { name: /Gift note/ })).toHaveValue("For the new kitchen");
  });

  it("after a no_address refusal, choosing where it goes clears the error", async () => {
    setup({ personName: "Sam", recipient: { kind: "own", city: "Austin", state: "TX" } }, { ok: false, error: "no_address" });
    await userEvent.click(screen.getByRole("button", { name: "Buy now · about $54.20" }));
    const dialog = await screen.findByRole("dialog", { name: "Where should it go?" });
    await fillAddress(dialog, { first: "Sam", last: "Rivera", line1: "1204 Elm St", city: "Austin", state: "TX", zip: "78704" });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a no_address refusal while a list owner shares the address points to Another address, never the person's form", async () => {
    setup({}, { ok: false, error: "no_address" });
    await userEvent.click(screen.getByRole("button", { name: "Buy now · about $54.20" }));
    const dialog = await screen.findByRole("dialog", { name: "Where should it go?" });
    expect(within(dialog).getByRole("radio", { name: "Another address" })).toBeChecked();
    await userEvent.click(within(dialog).getByRole("radio", { name: "Mom's address" }));
    expect(within(dialog).queryByLabelText("Street address")).toBeNull();
  });

  it("a busy refusal of an address typed for Sam re-reads the page and drops the typed one, so the address now on file shows", async () => {
    router.refresh.mockClear();
    setup({ personName: "Sam", recipient: { kind: "none" } }, { ok: false, error: "busy" });
    await userEvent.click(screen.getByRole("button", { name: /Ships to/ }));
    await fillAddress(await screen.findByRole("dialog"), { first: "Sam", last: "Rivera", line1: "1204 Elm St", city: "Austin", state: "TX", zip: "78704" });
    await userEvent.click(screen.getByRole("button", { name: "Buy now · about $54.20" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Busy, try again");
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /Ships to/ })).not.toHaveTextContent("Austin");
  });

  it("with no address the Ships to row reads Add Sam's address, and nothing is sent (AC-6)", () => {
    const { buyAction } = setup({ personName: "Sam", recipient: { kind: "none" } });
    expect(screen.getByRole("button", { name: /Ships to.*Add Sam's address/ })).toBeInTheDocument();
    expect(buyAction).not.toHaveBeenCalled();
  });

  it("tapping Buy now with no address opens Where should it go? on Sam's address with its form, calls no action and keeps the gift note (AC-6b)", async () => {
    const { buyAction } = setup({ personName: "Sam", recipient: { kind: "none" } });
    await typeNote("Happy birthday, Sam!");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · about $54.20" }));
    const dialog = await screen.findByRole("dialog", { name: "Where should it go?" });
    expect(within(dialog).getByRole("radio", { name: "Sam's address" })).toBeChecked();
    expect(within(dialog).getByLabelText("Street address")).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Sam doesn't have an address yet. Add it once and we'll remember it.");
    expect(dialog).toHaveTextContent("We'll save this as Sam's address when you buy");
    expect(buyAction).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("textbox", { name: /Gift note/ })).toHaveValue("Happy birthday, Sam!");
  });

  it("tapping the Add row opens the same dialog on Sam's address with its form (AC-6b)", async () => {
    const { buyAction } = setup({ personName: "Sam", recipient: { kind: "none" } });
    await userEvent.click(screen.getByRole("button", { name: /Ships to/ }));
    const dialog = await screen.findByRole("dialog", { name: "Where should it go?" });
    expect(within(dialog).getByRole("radio", { name: "Sam's address" })).toBeChecked();
    expect(within(dialog).getByLabelText("Street address")).toBeInTheDocument();
    expect(buyAction).not.toHaveBeenCalled();
  });

  it("Ship here with Sam's address typed fills the row, and Buy now sends it as Sam's (AC-6c)", async () => {
    const { buyAction } = setup({ personName: "Sam", recipient: { kind: "none" } });
    await typeNote("Happy birthday, Sam!");
    await userEvent.click(screen.getByRole("button", { name: /Ships to/ }));
    await fillAddress(await screen.findByRole("dialog"), { first: "Sam", last: "Rivera", line1: "1204 Elm St", city: "Austin", state: "TX", zip: "78704" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: /Ships to/ })).toHaveTextContent("Sam · Austin, TX");
    expect(screen.getByRole("textbox", { name: /Gift note/ })).toHaveValue("Happy birthday, Sam!");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · about $54.20" }));
    const form = buyAction.mock.calls[0][1];
    expect(form.get("shipTo")).toBe("recipient");
    expect(form.get("line1")).toBe("1204 Elm St");
    expect(form.get("city")).toBe("Austin");
    expect(form.get("state")).toBe("TX");
    expect(form.get("saveToPerson")).toBeNull();
    expect(form.get("note")).toBe("Happy birthday, Sam!");
  });

  it("My address with one saved is used as today; with none, the same form shows and Buy now sends it as mine (AC-6d)", async () => {
    const { buyAction } = setup({ personName: "Sam", recipient: { kind: "none" }, buyerAddress: null });
    await userEvent.click(screen.getByRole("button", { name: /Ships to/ }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("radio", { name: "My address" }));
    expect(dialog).toHaveTextContent("You don't have an address saved yet. Add it once and we'll remember it.");
    expect(dialog).toHaveTextContent("We'll save this as your address in Settings when you buy");
    expect(within(dialog).queryByRole("link")).toBeNull();
    await fillAddress(dialog, { first: "Alex", last: "Morgan", line1: "88 Pine Ave", city: "Denver", state: "CO", zip: "80203" });
    expect(screen.getByRole("button", { name: /Ships to/ })).toHaveTextContent("You · Denver, CO");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · about $54.20" }));
    const form = buyAction.mock.calls[0][1];
    expect(form.get("shipTo")).toBe("buyer");
    expect(form.get("line1")).toBe("88 Pine Ave");
    expect(form.get("city")).toBe("Denver");
  });

  it("when Settings couldn't be read, My address's form says it's saved only if Settings has none", async () => {
    setup({ personName: "Sam", recipient: { kind: "none" }, buyerAddress: null, buyerAddressUnread: true });
    await userEvent.click(screen.getByRole("button", { name: /Ships to/ }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("radio", { name: "My address" }));
    expect(within(dialog).getByLabelText("Street address")).toBeInTheDocument();
    expect(dialog).toHaveTextContent("We'll save this to Settings if you don't have an address there");
    expect(dialog).not.toHaveTextContent("We'll save this as your address in Settings when you buy");
    expect(dialog).not.toHaveTextContent("You don't have an address saved yet");
  });

  it("Another address starts unticked for a person with no address (AC-6e)", async () => {
    setup({ personName: "Sam", recipient: { kind: "none" } });
    await userEvent.click(screen.getByRole("button", { name: /Ships to/ }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("radio", { name: "Another address" }));
    expect(within(dialog).getByRole("checkbox", { name: "Save as Sam's address" })).not.toBeChecked();
  });

  it("ShipToDialog with offerOther false shows no Another address", async () => {
    render(
      <ShipToDialog
        open
        onOpenChange={() => {}}
        startKind="recipient"
        ask={false}
        choice={{ kind: "recipient" }}
        onChoose={() => {}}
        personName="Sam"
        recipient={{ kind: "own", city: "Albany", state: "NY" }}
        buyerAddress={{ city: "Columbus", state: "OH" }}
        buyerAddressUnread={false}
        offerOther={false}
      />,
    );
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByRole("radio").map((r) => r.getAttribute("aria-label"))).toEqual(["Sam's address", "My address"]);
    expect(within(dialog).queryByText("Another address")).toBeNull();
  });

  it("ships to me when chosen", async () => {
    const { buyAction } = setup();
    await userEvent.click(screen.getByRole("button", { name: /Ships to/ }));
    await userEvent.click(screen.getByRole("radio", { name: /My address/ }));
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByText("You · Columbus, OH")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Buy now · about $54.20" }));
    expect(buyAction.mock.calls[0][1].get("shipTo")).toBe("buyer");
  });

  it("AC-9w: a wallet buyer's switch of ship-to asks for no quote, and the figures and the form stay as saved", async () => {
    const { buyAction, quoteAction } = setup({ personName: "Sam", recipient: { kind: "none" } });
    await userEvent.click(screen.getByRole("button", { name: /Ships to/ }));
    await fillAddress(await screen.findByRole("dialog"), { first: "Sam", last: "Rivera", line1: "1 Main St", city: "Albany", state: "NY", zip: "12207" });
    await userEvent.click(screen.getByRole("button", { name: /Ships to/ }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("radio", { name: "My address" }));
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(quoteAction).not.toHaveBeenCalled();
    expect(within(screen.getByRole("list", { name: "What it costs" })).getByText("About $54.20")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Buy now · about $54.20" }));
    expect(buyAction.mock.calls[0][1].get("shownMaxCents")).toBeNull();
  });
});
