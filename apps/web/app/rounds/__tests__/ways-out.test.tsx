import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RoundPageIdea, RoundPageOrder } from "@/modules/concierge";
import { FixScreen, type CheckResult, type FixCard, type FixResult, type FixScreenProps } from "../[id]/fix/[orderId]/fix-screen";
import { failedGiftChoices } from "../failed-gift-choices";
import { WaysOut, type PickAgainResult, type SkipResult } from "../ways-out";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

// Remove this gift (T104): a failed gift with another in play, or the only gift of a round a list
// buy made. The server action is faked; ways-out-db.test.ts runs dropFailedOrder for real.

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
    priceCents: 1000,
    totalCents: 1240,
    overBudget: false,
    rank: n,
    status: "selected",
    arriveBy: "2026-12-12",
    claimed: false,
    claimedByMe: false,
    noLongerShared: false,
    livePrice: true,
    goodsCents: null,
    ...o,
  };
}

function order(o: Partial<RoundPageOrder> = {}): RoundPageOrder {
  return {
    id: "o1",
    ideaId: "i0",
    title: "Lotus Biscoff cookie butter",
    status: "failed",
    failureType: "out_of_stock",
    totalCents: null,
    refundCents: null,
    maxPriceCents: 1300,
    listBuy: false,
    feeCents: 0,
    estDeliveryDate: null,
    placedAt: null,
    deliveredAt: null,
    packages: [],
    handlingDaysMax: null,
    deliveryDaysMax: null,
    ...o,
  };
}

type ChoicesView = Parameters<typeof failedGiftChoices>[1];
/** A round needing attention for `order`, with two ideas and every order given counted in play. */
function roundOf(order: RoundPageOrder, o: Partial<Omit<ChoicesView, "round">> & { status?: string } = {}): ChoicesView {
  const liveOrders = o.liveOrders ?? [];
  const failedOrders = o.failedOrders ?? [order];
  return {
    round: { status: o.status ?? "needs_attention", personId: "p1" },
    ideas: o.ideas ?? [idea({ id: order.ideaId }), idea({ id: "b" })],
    liveOrders,
    failedOrders,
    inPlayOrderIds: o.inPlayOrderIds ?? [...liveOrders, ...failedOrders].map((x) => x.id),
  };
}

describe("failedGiftChoices: the ways out of a failed gift, on the fix page and the round screen", () => {
  const failed = order({ ideaId: "a" });
  const listFailed = order({ ideaId: "a", listBuy: true });
  const placed = order({ id: "o2", status: "placed", failureType: null });

  it("a round-screen pick that's the round's only gift: Pick a different gift and Skip, no Remove, no list", () => {
    expect(failedGiftChoices(failed, roundOf(failed))).toEqual({ canPick: true, canSkip: true, remove: null, listHref: null });
  });

  it("next to a placed gift, round-screen picks included (owner decision E): only Remove", () => {
    expect(failedGiftChoices(failed, roundOf(failed, { liveOrders: [placed] }))).toEqual({
      canPick: false,
      canSkip: false,
      remove: { kind: "company", others: 1 },
      listHref: null,
    });
  });

  it("next to another failed gift: Remove and Skip, no Pick", () => {
    const other = order({ id: "o2" });
    expect(failedGiftChoices(failed, roundOf(failed, { failedOrders: [failed, other] }))).toEqual({
      canPick: false,
      canSkip: true,
      remove: { kind: "company", others: 1 },
      listHref: null,
    });
  });

  it("next to a refunded gift, which drop_failed_order counts as in play: Remove (company)", () => {
    // A refunded order is in neither liveOrders nor failedOrders, only in inPlayOrderIds.
    const c = failedGiftChoices(failed, roundOf(failed, { inPlayOrderIds: [failed.id, "refunded-1"] }));
    expect(c.remove).toEqual({ kind: "company", others: 1 });
    expect(c.canPick).toBe(false);
  });

  it("the only gift of a round a list buy made: handed back, with its list, and never Pick or Skip (AC-20, AC-23)", () => {
    expect(failedGiftChoices(listFailed, roundOf(listFailed, { ideas: [idea({ id: "a", source: "list" })] }))).toEqual({
      canPick: false,
      canSkip: false,
      remove: { kind: "handed_back", others: 0 },
      listHref: "/people/p1/list",
    });
  });

  it("a list buy alone on a round with other ideas: removed back to choosing, never Pick or Skip", () => {
    expect(failedGiftChoices(listFailed, roundOf(listFailed, { ideas: [idea({ id: "a", source: "list" }), idea({ id: "b" })] }))).toEqual({
      canPick: false,
      canSkip: false,
      remove: { kind: "choosing", others: 0 },
      listHref: "/people/p1/list",
    });
  });

  it("a failed direct buy (an AI idea or saved gift bought straight): the same gift or Remove, and no See their list (AC-12)", () => {
    expect(failedGiftChoices(listFailed, roundOf(listFailed, { ideas: [idea({ id: "a", source: "direct" })] }))).toEqual({
      canPick: false,
      canSkip: false,
      remove: { kind: "handed_back", others: 0 },
      listHref: null,
    });
  });

  it("no Skip for a round-screen gift while a failed list buy is on the round", () => {
    const c = failedGiftChoices(failed, roundOf(failed, { failedOrders: [failed, order({ id: "o2", listBuy: true })] }));
    expect(c.canSkip).toBe(false);
  });

  it("nothing to remove or pick on a round that doesn't need attention", () => {
    const c = failedGiftChoices(failed, roundOf(failed, { status: "ordered", liveOrders: [placed] }));
    expect(c.remove).toBeNull();
    expect(c.canPick).toBe(false);
  });
});

function ways(o: Partial<Parameters<typeof WaysOut>[0]> = {}, pick: PickAgainResult = { ok: true, branch: "company" }) {
  const pickAction = vi.fn(async (...a: [string, string]): Promise<PickAgainResult> => (void a, pick));
  const skipAction = vi.fn(async (...a: [string, string[]]): Promise<SkipResult> => (void a, { ok: true }));
  render(
    <WaysOut
      roundId="r1"
      orderId="o1"
      giftTitle="Lotus Biscoff cookie butter"
      failureType="out_of_stock"
      personName="Jennifer Allen"
      occasionKind="birthday"
      canPick={false}
      canSkip={false}
      pickAction={pickAction}
      skipAction={skipAction}
      shownOrderIds={["o1"]}
      {...o}
    />,
  );
  return { pickAction, skipAction };
}

describe("WaysOut: Remove this gift", () => {
  it("with another gift in play it's an outline button with the helper line, in the person's first name", () => {
    ways({ remove: { kind: "company", others: 1 } });
    const button = screen.getByRole("button", { name: "Remove this gift" });
    expect(button).toHaveClass("border", "bg-background");
    expect(screen.getByText("Nothing will be bought in its place. Jennifer's other birthday gift isn't affected.")).toBeInTheDocument();
  });

  it("says gifts when there are several others, and 'gift' when the occasion can't be read", () => {
    ways({ remove: { kind: "company", others: 2 }, occasionKind: "christmas" });
    expect(screen.getByText("Nothing will be bought in its place. Jennifer's other Christmas gifts aren't affected.")).toBeInTheDocument();
  });

  it("the only gift of a list-made round says the occasion goes back to its usual ideas", () => {
    ways({ remove: { kind: "handed_back", others: 0 } });
    expect(screen.getByText("Nothing will be bought in its place. We'll look for ideas for Jennifer's birthday as usual.")).toBeInTheDocument();
  });

  it("a list buy alone on a round with other ideas says those stay to pick from", () => {
    ways({ remove: { kind: "choosing", others: 0 } });
    expect(screen.getByText("Nothing will be bought in its place. You can still pick from Jennifer's other birthday ideas.")).toBeInTheDocument();
  });

  it("asks first, and Keep it removes nothing", async () => {
    const { pickAction } = ways({ remove: { kind: "company", others: 1 } });
    await userEvent.click(screen.getByRole("button", { name: "Remove this gift" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove the Lotus Biscoff cookie butter?" });
    expect(dialog).toHaveTextContent("Nothing will be bought in its place. Jennifer's other birthday gift isn't affected.");
    await userEvent.click(screen.getByRole("button", { name: "Keep it" }));
    expect(pickAction).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Remove it posts the server action and opens the round", async () => {
    router.push.mockClear();
    const { pickAction } = ways({ remove: { kind: "company", others: 1 } });
    await userEvent.click(screen.getByRole("button", { name: "Remove this gift" }));
    await userEvent.click(await screen.findByRole("button", { name: "Remove it" }));
    expect(pickAction).toHaveBeenCalledWith("r1", "o1");
    await vi.waitFor(() => expect(router.push).toHaveBeenCalledWith("/rounds/r1"));
  });

  it("a refused remove says so and stays", async () => {
    router.push.mockClear();
    ways({ remove: { kind: "company", others: 1 } }, { ok: false, error: "busy" });
    await userEvent.click(screen.getByRole("button", { name: "Remove this gift" }));
    await userEvent.click(await screen.findByRole("button", { name: "Remove it" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This round is busy right now. Try again in a minute.");
    expect(router.push).not.toHaveBeenCalled();
  });

  it("See their list links to the person's list", () => {
    ways({ remove: { kind: "company", others: 1 }, listHref: "/people/p1/list" });
    expect(screen.getByRole("link", { name: "See Jennifer's list" })).toHaveAttribute("href", "/people/p1/list");
  });

  it("nothing without a way out", () => {
    ways();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("region", { name: "Other choices" })).toBeNull();
  });
});


const NOTICE = "Checking today's price is a live lookup, which costs real money: about 1¢.";
const CARD: FixCard = {
  on: true,
  hasCard: true,
  fee: { label: "GiftsAF fee", pricingNote: "Launch pricing: at cost", zincFeeCents: 100, aiCents: 65, runningCents: 35, cardFeeBps: 290, cardFeeFixedCents: 30 },
  fees: { marginCents: 100, zincFeeCents: 100, cardFeeBps: 290, cardFeeFixedCents: 30 },
  goodsFor: { x: 1148 },
  cardReturn: null,
  startCard: vi.fn(async () => ({ ok: true as const, url: "https://stripe.test" })),
  maxFor: { x: 1364 },
};
const CAKE_TESTER = order({ id: "o2", title: "Cake tester", status: "placed", failureType: null });

/**
 * Jennifer's failed gift `x` on its fix page, with the ways out the page works out for it
 * (failedGiftChoices): by default a list buy next to the placed cake tester.
 */
function fix(o: { order?: Partial<RoundPageOrder>; idea?: Partial<RoundPageIdea>; liveOrders?: RoundPageOrder[]; props?: Partial<FixScreenProps> } = {}) {
  const failedIdea = idea({ id: "x", title: "Lotus Biscoff cookie butter", source: "list", listItemId: "li1", ...o.idea });
  const failed = order({ ideaId: "x", listBuy: true, ...o.order });
  const liveOrders = o.liveOrders ?? [CAKE_TESTER];
  const choices = failedGiftChoices(failed, roundOf(failed, { liveOrders, ideas: [failedIdea, idea({ id: "b" })] }));
  const props: FixScreenProps = {
    roundId: "r1",
    personId: "p1",
    personName: "Jennifer",
    shipByDeadline: "2026-12-22",
    order: failed,
    idea: failedIdea,
    nextBest: null,
    budgetCents: 3000,
    overBudgetPct: 10,
    committedCents: 0,
    feeCents: 100,
    priceCheckNotice: NOTICE,
    recipient: { kind: "own", city: "Dayton", state: "OH" },
    buyerAddress: { city: "Columbus", state: "OH" },
    returnPath: "/rounds/r1/fix/o1",
    checkPriceAction: vi.fn(async (): Promise<CheckResult> => ({ ok: true, oldCents: 1240, newCents: 1300 })),
    replaceAction: vi.fn(async (): Promise<FixResult> => ({ ok: true, status: "ordered", reason: null })),
    occasionKind: "birthday",
    pickAgainAction: vi.fn(async (): Promise<PickAgainResult> => ({ ok: true, branch: "company" })),
    skipRoundAction: vi.fn(async (): Promise<SkipResult> => ({ ok: true })),
    ...choices,
    onItsWay: liveOrders.length === 1 && ["placed", "shipped"].includes(liveOrders[0].status) ? liveOrders[0].title : null,
    ...o.props,
  };
  return render(<FixScreen {...props} />);
}

describe("FixScreen: a failed list gift (AC-22, AC-23)", () => {
  it("out of stock next to the cake tester: says the other gift is on its way, See Jennifer's list and Remove, nothing else (mock-up 3i)", () => {
    fix();
    expect(screen.getByText(/Jennifer's Cake tester is still on its way\./)).toBeInTheDocument();
    // Nothing to buy here, so no deadline to choose by.
    expect(screen.queryByText(/Choose by/)).toBeNull();
    expect(screen.getByRole("link", { name: "See Jennifer's list" })).toHaveAttribute("href", "/people/p1/list");
    expect(screen.getByRole("button", { name: "Remove this gift" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Or the next-best idea" })).toBeNull();
    expect(screen.queryByRole("link", { name: "See all ideas" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Pick a different gift|^Skip/ })).toBeNull();
  });

  it("a price rise: Check today's price, then Buy at about the new price, beside Remove", async () => {
    fix({ order: { failureType: "price_up" } });
    expect(screen.getByText(/Choose by/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Check today's price" }));
    expect(await screen.findByRole("button", { name: "Buy at about $13" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove this gift" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See Jennifer's list" })).toBeInTheDocument();
  });

  it("an address failure still offers the address fix for the same gift", () => {
    fix({ order: { failureType: "address_rejected" } });
    expect(screen.getByRole("heading", { name: "Send it somewhere else" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove this gift" })).toBeInTheDocument();
  });

  it.each(["price_up", "out_of_stock"])("priced from the list (a store Zinc can only check), %s gets only Remove and See their list (T81)", (failureType) => {
    fix({ order: { failureType }, idea: { livePrice: false } });
    expect(screen.queryByRole("button", { name: "Check today's price" })).toBeNull();
    expect(screen.queryByText(/We can't check today's price/)).toBeNull();
    expect(screen.queryByRole("note")).toBeNull();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Remove this gift"]);
    expect(screen.getByRole("link", { name: "See Jennifer's list" })).toBeInTheDocument();
  });

  it("priced from the list, an address failure still offers the address fix at the saved estimate", () => {
    fix({ order: { failureType: "address_withdrawn" }, idea: { livePrice: false } });
    expect(screen.getByRole("heading", { name: "Send it somewhere else" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Ship it to me · buy for about/ })).toBeInTheDocument();
  });

  it("priced from the list, a card that couldn't be charged still offers Buy again at the saved estimate", () => {
    fix({ order: { failureType: "card_needed", fundingMode: "connect" }, idea: { livePrice: false }, props: { card: CARD } });
    expect(screen.getByRole("button", { name: /^Buy again · \$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove this gift" })).toBeInTheDocument();
  });

  it("priced from the list, a store failure that may be tried again still offers Try this gift again", () => {
    fix({ order: { failureType: "failed", fundingMode: "connect", canRetry: true }, idea: { livePrice: false }, props: { card: CARD } });
    expect(screen.getByRole("button", { name: /^Try this gift again · \$/ })).toBeInTheDocument();
  });

  it("a list buy alone on a round with other ideas: Remove goes back to choosing, no Pick or Skip", () => {
    fix({ liveOrders: [] });
    expect(screen.getByText("Nothing will be bought in its place. You can still pick from Jennifer's other birthday ideas.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Pick a different gift|^Skip/ })).toBeNull();
  });

  it("a round-screen pick with another gift in play gets Remove beside its fixes and See all ideas, no list", () => {
    fix({ order: { listBuy: false }, idea: { source: "generated", listItemId: null } });
    expect(screen.getByRole("button", { name: "Remove this gift" })).toBeInTheDocument();
    expect(screen.getByText("Nothing will be bought in its place. Jennifer's other birthday gift isn't affected.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See all ideas" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /list/ })).toBeNull();
  });
});
