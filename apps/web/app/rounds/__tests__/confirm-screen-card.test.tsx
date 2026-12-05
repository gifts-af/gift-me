import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FeeSheet, RoundPageIdea } from "@/modules/concierge";
import { ConfirmScreen, type BuyResult, type ConfirmCard, type ConfirmScreenProps } from "../[id]/buy/confirm-screen";
import type { StartCardResult } from "../card-ui";
import type { QuoteActionResult } from "../actions";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

// The confirm page for a card buyer (ALL-98 mock-ups 1a to 1d and 2). The mock-ups' example: a
// $22.59 mouse pad, the $2.00 fixed fee and a 10% cap, so $25.64 at today's price and $27.97 at
// most. The server actions are faked; the real ones run in e2e/card-payments.spec.ts, and
// approveAndBuy's shownMaxCents check in approval-db.test.ts.

const FEE: FeeSheet = {
  label: "GiftsAF fee",
  pricingNote: "Launch pricing: at cost",
  zincFeeCents: 100,
  aiCents: 65,
  runningCents: 35,
  cardFeeBps: 290,
  cardFeeFixedCents: 30,
};

function idea(o: Partial<RoundPageIdea> = {}): RoundPageIdea {
  return {
    id: "i1",
    title: "Mouse pad",
    reason: null,
    retailer: "amazon",
    productUrl: "https://www.amazon.com/dp/B01",
    imageUrl: null,
    source: "generated",
    listItemId: null,
    priceCents: 2000,
    totalCents: 2564,
    goodsCents: 2259,
    overBudget: false,
    rank: 1,
    status: "proposed",
    arriveBy: "2027-03-10",
    claimed: false,
    claimedByMe: false,
    noLongerShared: false,
    livePrice: true,
    ...o,
  };
}

function setup(
  card: Partial<ConfirmCard> = {},
  result: BuyResult = { ok: true, status: "ordered", reason: null },
  start: StartCardResult = { ok: true, url: "https://checkout.stripe.test/c/cs_1" },
  neverMoreThanCents = 2797,
  o: Partial<ConfirmScreenProps> = {},
) {
  const buyAction = vi.fn(async (...a: [string, FormData]): Promise<BuyResult> => (void a, result));
  const startCard = vi.fn(async (): Promise<StartCardResult> => start);
  const quoteAction = vi.fn(async (...a: [string, FormData]): Promise<QuoteActionResult> => (void a, { ok: false, error: "not_found" }));
  const props: ConfirmScreenProps = {
    roundId: "r1",
    personName: "Jimmy",
    ideas: [idea()],
    blocked: null,
    budgetCents: 3000,
    overBudgetPct: 10,
    feeCents: 100,
    neverMoreThanCents,
    giftMessageMax: 240,
    balanceCents: null,
    recipient: { kind: "own", city: "Austin", state: "TX" },
    buyerAddress: null,
    buyerAddressUnread: false,
    buyAction,
    quoteAction,
    card: { on: true, hasCard: true, needsPhone: false, fee: FEE, capGoodsCents: 2485, cardReturn: null, goodsFor: { i1: 2259 }, startCard, ...card },
    ...o,
  };
  render(<ConfirmScreen {...props} />);
  return { buyAction, startCard };
}

describe("ConfirmScreen for a card buyer", () => {
  it("no cap line when the cap is the Total itself (no budget, or a confirmed over-budget round)", () => {
    setup({}, undefined, undefined, 2564);
    const lines = screen.getByRole("list", { name: "What it costs" });
    expect(within(lines).getByText("Total").nextSibling).toHaveTextContent("$25.64");
    expect(lines).not.toHaveTextContent("never charge more than");
  });

  it("AC-4, AC-5: the gift, one GiftsAF fee line, one Total and the cap line; no Zinc, no estimate", () => {
    setup();
    const lines = screen.getByRole("list", { name: "What it costs" });
    expect(within(lines).getByText("Price, shipping and tax").nextSibling).toHaveTextContent("$22.59");
    expect(within(lines).getByText("GiftsAF fee").closest("li")).toHaveTextContent("$3.05");
    expect(within(lines).getByText("Total").nextSibling).toHaveTextContent("$25.64");
    expect(lines).toHaveTextContent("If Amazon's price changes before we order, we'll never charge more than $27.97.");
    // The idea's own price is the goods alone.
    expect(screen.getAllByText("$22.59").length).toBeGreaterThanOrEqual(2);
    expect(document.body).not.toHaveTextContent(/Zinc|balance|Never more than|Estimated|About|about|Most you'll pay/);
  });

  it("1b: a saved card, the card money notice and Buy now, which sends the Most you'll pay shown", async () => {
    const { buyAction } = setup();
    expect(screen.getByText("Saved card")).toBeInTheDocument();
    expect(screen.getByText("Charged only when you tap Buy now.")).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent("Each gift costs its price plus the GiftsAF fee, charged to your card.");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $25.64" }));
    expect(buyAction.mock.calls[0][1].get("shownMaxCents")).toBe("2797");
    expect(await screen.findByText("Ordered")).toBeInTheDocument();
  });

  it("AC-1, AC-5 (1a): no card: Add a card, with no phone asked there, and there's no Buy now", async () => {
    const { startCard, buyAction } = setup({ hasCard: false, needsPhone: true });
    expect(screen.queryByRole("button", { name: /Buy now/ })).toBeNull();
    expect(screen.queryByLabelText("Your phone")).toBeNull();
    expect(screen.getByText(/Nothing is bought until you tap Buy now\./)).toBeInTheDocument();
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    try {
      await userEvent.click(screen.getByRole("button", { name: "Add a card" }));
      expect(startCard).toHaveBeenCalledWith();
      await vi.waitFor(() => expect(assign).toHaveBeenCalledWith("https://checkout.stripe.test/c/cs_1"));
    } finally {
      vi.unstubAllGlobals();
    }
    expect(buyAction).not.toHaveBeenCalled();
  });

  it("AC-5: a card and no phone asks for the phone above Buy now, which sends it", async () => {
    const { buyAction } = setup({ hasCard: true, needsPhone: true });
    const field = screen.getByLabelText("Your phone");
    const buy = screen.getByRole("button", { name: "Buy now · $25.64" });
    // Above the button.
    expect(field.compareDocumentPosition(buy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.type(field, "(555) 123-4567");
    await userEvent.click(buy);
    expect(buyAction.mock.calls[0][1].get("phone")).toBe("(555) 123-4567");
    expect(await screen.findByText("Ordered")).toBeInTheDocument();
  });

  it("AC-5: a refused phone says what to fix and stays on the page, with the button", async () => {
    setup({ hasCard: true, needsPhone: true }, { ok: false, error: "bad_phone" });
    await userEvent.type(screen.getByLabelText("Your phone"), "555");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $25.64" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a valid 10-digit US phone number.");
    expect(screen.getByRole("button", { name: "Buy now · $25.64" })).toBeInTheDocument();
  });

  it("a phone that couldn't be saved says nothing was bought and stays on the page, with the phone", async () => {
    setup({ hasCard: true, needsPhone: true }, { ok: false, error: "try_again" });
    await userEvent.type(screen.getByLabelText("Your phone"), "(555) 123-4567");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $25.64" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Nothing was bought. Try again in a minute.");
    expect(screen.getByLabelText("Your phone")).toHaveValue("(555) 123-4567");
    expect(screen.getByRole("button", { name: "Buy now · $25.64" })).toBeInTheDocument();
  });

  it("a phone already saved isn't asked again, and Buy now sends none", async () => {
    const { buyAction } = setup({ hasCard: true, needsPhone: false });
    expect(screen.queryByLabelText("Your phone")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $25.64" }));
    expect(buyAction.mock.calls[0][1].has("phone")).toBe(false);
  });

  it("Change on the saved card opens Stripe's page again", async () => {
    const { startCard } = setup();
    vi.stubGlobal("location", { ...window.location, assign: vi.fn() });
    try {
      await userEvent.click(screen.getByRole("button", { name: "Change card" }));
      expect(startCard).toHaveBeenCalledWith();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("AC-12 (1c): paused shows Buying is paused, with no Add a card, no Buy now and no ship-to", () => {
    setup({ on: false, hasCard: false });
    expect(screen.getByRole("status")).toHaveTextContent("Buying is pausedWe can't buy gifts right now. Nothing was bought. We'll email you when it's back on.");
    expect(screen.queryByRole("button", { name: /Add a card|Buy/ })).toBeNull();
    expect(screen.queryByText("Ships to")).toBeNull();
    expect(screen.getByRole("link", { name: "See the other ideas" })).toHaveAttribute("href", "/rounds/r1");
  });

  it("back from Stripe after cancelling says no card was saved", () => {
    setup({ hasCard: false, cardReturn: "cancelled" });
    expect(screen.getByText("No card was saved. Nothing was bought.")).toBeInTheDocument();
  });

  it("AC-4: a higher cap from the server buys nothing, shows the new figure and asks again", async () => {
    const { buyAction } = setup({}, { ok: false, error: "price_changed", neverMoreThanCents: 2850 });
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $25.64" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The most we'd charge is now $28.50. Nothing was bought.");
    expect(screen.getByRole("list", { name: "What it costs" })).toHaveTextContent("we'll never charge more than $28.50.");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $25.64" }));
    expect(buyAction.mock.calls[1][1].get("shownMaxCents")).toBe("2850");
  });

  it("with no address the Ships to row reads Add Sam's address, and nothing is sent (AC-6)", () => {
    const { buyAction } = setup({}, undefined, undefined, undefined, { personName: "Sam", recipient: { kind: "none" } });
    expect(screen.getByRole("button", { name: /Ships to.*Add Sam's address/ })).toBeInTheDocument();
    expect(buyAction).not.toHaveBeenCalled();
  });

  it("tapping Buy now with no address opens Where should it go? on Sam's address with its form, calls no action and keeps the gift note (AC-6b)", async () => {
    const { buyAction } = setup({}, undefined, undefined, undefined, { personName: "Sam", recipient: { kind: "none" } });
    await userEvent.click(screen.getByRole("button", { name: /Gift note/ }));
    await userEvent.type(screen.getByRole("textbox", { name: /Gift note/ }), "Happy birthday, Sam!");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $25.64" }));
    const dialog = await screen.findByRole("dialog", { name: "Where should it go?" });
    expect(within(dialog).getByRole("radio", { name: "Sam's address" })).toBeChecked();
    expect(within(dialog).getByLabelText("Street address")).toBeInTheDocument();
    expect(buyAction).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("textbox", { name: /Gift note/ })).toHaveValue("Happy birthday, Sam!");
  });

  it("AC-4 (2a, 2b): the (i) breakdown lists each part, launch pricing and what the cap allows", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "What's in the GiftsAF fee" }));
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).getByText("Launch pricing: at cost")).toBeInTheDocument();
    const row = (name: string) => within(sheet).getByText(name).closest("tr")!;
    expect(row("Ordering")).toHaveTextContent("$1.00");
    expect(row("AI suggestions")).toHaveTextContent("$0.65");
    expect(row("Hosting")).toHaveTextContent("$0.35");
    expect(row("Card fee")).toHaveTextContent("what the card company charges: 2.9% + 30¢ of $25.64$1.05");
    expect(sheet).toHaveTextContent("If the price goes up before we order (up to $24.85), the card fee goes up with it, to at most $1.12. We'll never charge more than $27.97.");
    expect(sheet).toHaveTextContent(
      "Every penny of this fee pays for what your gift costs to run: the ordering service, the AI ideas and store lookups, the app's infrastructure, and the card company. We add nothing on top.",
    );
    expect(sheet).not.toHaveTextContent("We don't make money on the fee yet");
    expect(row("Ordering")).toHaveTextContent("Paid to the ordering service that buys it from the store. GiftsAF keeps none of it.");
    expect(row("AI suggestions")).toHaveTextContent("the AI that finds ideas and the store lookups that price them");
    expect(row("AI suggestions")).toHaveTextContent("our estimate per gift");
    expect(row("Hosting")).toHaveTextContent("the infrastructure that runs the app, our estimate per gift");
    await userEvent.click(within(sheet).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

// The buy screen re-prices for where it ships. The spec's example: a $50.00 pick with no
// shipping, no budget, Sam with no address and the buyer's Settings address in Texas; the page
// loads at the flat 8%. quoteAction is faked with the figures quoteRound gives for each place
// (quote-db.test.ts proves them against the real database; approve-tax-db.test.ts that approval
// checks the shownMaxCents sent here).

type Typed = { first: string; last: string; line1: string; city: string; state: string; zip: string };
const NY: Typed = { first: "Sam", last: "Rivera", line1: "1 Main St", city: "Albany", state: "NY", zip: "12207" };
const OR: Typed = { first: "Sam", last: "Rivera", line1: "2 Oak St", city: "Portland", state: "OR", zip: "97201" };
const LA: Typed = { first: "Sam", last: "Rivera", line1: "3 Bay St", city: "New Orleans", state: "LA", zip: "70112" };

type Quoted = Extract<QuoteActionResult, { ok: true }>;
const at = (goods: number, total: number, o: Partial<Quoted> = {}): Quoted => ({
  ok: true,
  goodsFor: { i1: goods },
  totalCents: total,
  fit: "within",
  capGoodsCents: goods,
  neverMoreThanCents: total,
  ...o,
});
// By where the form says it ships: a typed address by its state, else the choice.
const PRICES: Record<string, Quoted> = { NY: at(5477, 5821), buyer: at(5460, 5804), OR: at(5000, 5330), LA: at(5477, 5821), recipient: at(5400, 5742) };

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

/** Types an address for Sam ("Ship here"); with one typed already the form starts filled, so it's cleared first. */
async function shipToSam(a: Typed) {
  await userEvent.click(screen.getByRole("button", { name: /Ships to/ }));
  const dialog = await screen.findByRole("dialog", { name: "Where should it go?" });
  await userEvent.click(within(dialog).getByRole("radio", { name: "Sam's address" }));
  for (const label of ["First name", "Last name", "Street address", "City", "ZIP code"]) await userEvent.clear(within(dialog).getByLabelText(label));
  await fillAddress(dialog, a);
}

async function shipToMe() {
  await userEvent.click(screen.getByRole("button", { name: /Ships to/ }));
  const dialog = await screen.findByRole("dialog", { name: "Where should it go?" });
  await userEvent.click(within(dialog).getByRole("radio", { name: "My address" }));
  await userEvent.click(within(dialog).getByRole("button", { name: "Done" }));
}

function priced(o: { prices?: Record<string, Quoted>; result?: BuyResult | BuyResult[]; budgetCents?: number | null; quoteFailed?: boolean } = {}) {
  const prices = o.prices ?? PRICES;
  const results = Array.isArray(o.result) ? [...o.result] : [o.result ?? { ok: true, status: "ordered", reason: null }];
  const buyAction = vi.fn(async (...a: [string, FormData]): Promise<BuyResult> => (void a, results.length > 1 ? results.shift()! : results[0]));
  const quoteAction = vi.fn(async (_roundId: string, form: FormData): Promise<QuoteActionResult> => {
    const key = form.get("line1") ? String(form.get("state")) : String(form.get("shipTo"));
    return prices[key] ?? { ok: false, error: "no_address" };
  });
  const props: ConfirmScreenProps = {
    roundId: "r1",
    personName: "Sam",
    ideas: [idea({ title: "Desk lamp", priceCents: 5000, totalCents: 5742, goodsCents: 5400 })],
    blocked: null,
    budgetCents: o.budgetCents === undefined ? null : o.budgetCents,
    overBudgetPct: 10,
    feeCents: 100,
    neverMoreThanCents: 5742,
    giftMessageMax: 240,
    balanceCents: null,
    recipient: { kind: "none" },
    buyerAddress: { city: "Austin", state: "TX" },
    buyerAddressUnread: false,
    buyAction,
    quoteAction,
    card: { on: true, hasCard: true, needsPhone: false, fee: FEE, capGoodsCents: 5400, cardReturn: null, goodsFor: { i1: 5400 }, startCard: vi.fn() },
    ...(o.quoteFailed ? { quoteFailed: true } : {}),
  };
  render(<ConfirmScreen {...props} />);
  return { buyAction, quoteAction };
}

const costs = () => screen.getByRole("list", { name: "What it costs" });
const shown = (label: string) => within(costs()).getByText(label).nextSibling;

describe("ConfirmScreen re-prices a card buyer's figures for where it ships", () => {
  it("AC-9: it loads at the saved figures and asks for no quote", () => {
    const { quoteAction } = priced();
    expect(shown("Price, shipping and tax")).toHaveTextContent("$54");
    expect(shown("Total")).toHaveTextContent("$57.42");
    expect(screen.getByRole("button", { name: "Buy now · $57.42" })).toBeInTheDocument();
    expect(quoteAction).not.toHaveBeenCalled();
  });

  it("AC-9b: Ship here with a New York address quotes once for it, shows its figures, and Buy now sends its cap", async () => {
    const { quoteAction, buyAction } = priced();
    await shipToSam(NY);
    expect(quoteAction).toHaveBeenCalledTimes(1);
    const [roundId, form] = quoteAction.mock.calls[0];
    expect(roundId).toBe("r1");
    expect(form.get("ideas")).toBe("i1");
    expect(form.get("shipTo")).toBe("recipient");
    expect(form.get("line1")).toBe("1 Main St");
    expect(form.get("state")).toBe("NY");
    expect(form.get("zip")).toBe("12207");
    expect(await screen.findByRole("button", { name: "Buy now · $58.21" })).toBeInTheDocument();
    expect(shown("Price, shipping and tax")).toHaveTextContent("$54.77");
    expect(shown("Total")).toHaveTextContent("$58.21");
    // The gift's own figure is its goods at the new rate.
    expect(screen.getAllByText("$54.77").length).toBeGreaterThanOrEqual(2);
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $58.21" }));
    const sent = buyAction.mock.calls[0][1];
    expect(sent.get("shownMaxCents")).toBe("5821");
    expect(sent.get("state")).toBe("NY");
  });

  it("AC-9b: the (i) breakdown's cap is the quote's", async () => {
    priced({ prices: { ...PRICES, NY: at(5477, 5821, { capGoodsCents: 6025, neverMoreThanCents: 6400 }) } });
    await shipToSam(NY);
    await screen.findByRole("button", { name: "Buy now · $58.21" });
    expect(costs()).toHaveTextContent("we'll never charge more than $64.");
    await userEvent.click(screen.getByRole("button", { name: "What's in the GiftsAF fee" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("If the price goes up before we order (up to $60.25)");
  });

  it("AC-9c, AC-9d: My address, then back to Sam, each quote once and show their figures", async () => {
    const { quoteAction } = priced();
    await shipToSam(NY);
    await screen.findByRole("button", { name: "Buy now · $58.21" });
    await shipToMe();
    expect(quoteAction).toHaveBeenCalledTimes(2);
    expect(quoteAction.mock.calls[1][1].get("shipTo")).toBe("buyer");
    expect(quoteAction.mock.calls[1][1].get("line1")).toBeNull();
    expect(await screen.findByRole("button", { name: "Buy now · $58.04" })).toBeInTheDocument();
    expect(shown("Price, shipping and tax")).toHaveTextContent("$54.60");
    // Back to Sam: the address typed for Sam is still there, so it ships, and prices, there again.
    await userEvent.click(screen.getByRole("button", { name: /Ships to/ }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("radio", { name: "Sam's address" }));
    for (const label of ["First name", "Last name", "Street address", "City", "ZIP code"]) await userEvent.clear(within(dialog).getByLabelText(label));
    await fillAddress(dialog, NY);
    expect(quoteAction).toHaveBeenCalledTimes(3);
    expect(await screen.findByRole("button", { name: "Buy now · $58.21" })).toBeInTheDocument();
  });

  it("AC-9e: a typed Oregon address shows no tax", async () => {
    priced();
    await shipToSam(OR);
    expect(await screen.findByRole("button", { name: "Buy now · $53.30" })).toBeInTheDocument();
    expect(shown("Price, shipping and tax")).toHaveTextContent("$50");
  });

  it("AC-9f: a quote over the budget says how far and offers Buy anyway, which sends over", async () => {
    const { buyAction } = priced({ budgetCents: 10200, prices: { ...PRICES, LA: at(10002, 10481, { fit: "over", neverMoreThanCents: 10481 }) } });
    await shipToSam(LA);
    expect(await screen.findByRole("button", { name: "Buy anyway · $104.81" })).toBeInTheDocument();
    expect(screen.getByText("$2.81 over Sam's $102 budget.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Buy anyway · $104.81" }));
    expect(buyAction.mock.calls[0][1].get("over")).toBe("1");
  });

  it("AC-9g: a quote past the allowance can't be bought", async () => {
    priced({ budgetCents: 9300, prices: { ...PRICES, LA: at(10002, 10481, { fit: "dropped", capGoodsCents: null, neverMoreThanCents: null }) } });
    await shipToSam(LA);
    expect(await screen.findByText("Over the most you allowed ($102.30)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Buy/ })).toBeNull();
  });

  it("Buy now is disabled while a quote is on its way", async () => {
    let answer: (r: QuoteActionResult) => void = () => {};
    const { quoteAction } = priced();
    quoteAction.mockImplementationOnce(() => new Promise<QuoteActionResult>((resolve) => (answer = resolve)));
    await shipToSam(NY);
    expect(screen.getByRole("button", { name: /^Buy now/ })).toBeDisabled();
    answer(PRICES.NY);
    expect(await screen.findByRole("button", { name: "Buy now · $58.21" })).toBeEnabled();
  });

  it("only the latest quote is shown when an earlier one answers last", async () => {
    let answer: (r: QuoteActionResult) => void = () => {};
    const { quoteAction } = priced();
    quoteAction.mockImplementationOnce(() => new Promise<QuoteActionResult>((resolve) => (answer = resolve)));
    await shipToSam(NY);
    await shipToSam(OR);
    expect(await screen.findByRole("button", { name: "Buy now · $53.30" })).toBeEnabled();
    answer(PRICES.NY);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByRole("button", { name: "Buy now · $53.30" })).toBeInTheDocument();
  });

  it("a refused quote says so in words and stays on the page, with Buy off until a quote comes back", async () => {
    priced({ prices: { ...PRICES, NY: undefined as unknown as Quoted } });
    await shipToSam(NY);
    expect(await screen.findByRole("alert")).toHaveTextContent("We need an address");
    expect(screen.getByRole("button", { name: /^Buy now/ })).toBeDisabled();
    await shipToSam(OR);
    expect(await screen.findByRole("button", { name: "Buy now · $53.30" })).toBeEnabled();
  });

  it("a quote that fails keeps Buy off, with a try-again note, until one succeeds: never the last place's figures", async () => {
    const { quoteAction, buyAction } = priced();
    await shipToSam(NY);
    expect(await screen.findByRole("button", { name: "Buy now · $58.21" })).toBeEnabled();
    quoteAction.mockImplementationOnce(async () => {
      throw new Error("down");
    });
    await shipToSam(OR);
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't work out the price");
    expect(screen.getByRole("button", { name: /^Buy now/ })).toBeDisabled();
    // Try again asks for the same place once more.
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(quoteAction).toHaveBeenCalledTimes(3);
    expect(quoteAction.mock.calls[2][1].get("state")).toBe("OR");
    expect(await screen.findByRole("button", { name: "Buy now · $53.30" })).toBeEnabled();
    expect(screen.queryByText(/We couldn't work out the price/)).toBeNull();
    expect(buyAction).not.toHaveBeenCalled();
  });

  it("when the page couldn't price it on load, it shows the saved figures with Buy off and a try-again note", async () => {
    const { quoteAction } = priced({ quoteFailed: true });
    expect(shown("Total")).toHaveTextContent("$57.42");
    expect(screen.getByRole("alert")).toHaveTextContent("We couldn't work out the price");
    expect(screen.getByRole("button", { name: /^Buy now/ })).toBeDisabled();
    expect(quoteAction).not.toHaveBeenCalled();
    await shipToSam(NY);
    expect(await screen.findByRole("button", { name: "Buy now · $58.21" })).toBeEnabled();
  });

  it("stale cap: a New York price_changed, then Oregon, shows and sends Oregon's cap, not New York's", async () => {
    const { buyAction } = priced({ result: [{ ok: false, error: "price_changed", neverMoreThanCents: 5900 }, { ok: true, status: "ordered", reason: null }] });
    await shipToSam(NY);
    await userEvent.click(await screen.findByRole("button", { name: "Buy now · $58.21" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The most we'd charge is now $59.");
    expect(costs()).toHaveTextContent("we'll never charge more than $59.");
    await shipToSam(OR);
    await userEvent.click(await screen.findByRole("button", { name: "Buy now · $53.30" }));
    expect(buyAction.mock.calls[1][1].get("shownMaxCents")).toBe("5330");
    expect(buyAction.mock.calls[1][1].get("state")).toBe("OR");
  });

  it("stale confirmation: a Louisiana needs_confirmation no longer offers Buy anyway after switching to Oregon", async () => {
    const { buyAction } = priced({ budgetCents: 10200, result: { ok: false, error: "needs_confirmation" } });
    await shipToSam(LA);
    await userEvent.click(await screen.findByRole("button", { name: "Buy now · $58.21" }));
    expect(await screen.findByRole("button", { name: "Buy anyway · $58.21" })).toBeInTheDocument();
    await shipToSam(OR);
    expect(await screen.findByRole("button", { name: "Buy now · $53.30" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $53.30" }));
    expect(buyAction.mock.calls[1][1].get("over")).toBeNull();
  });
});
