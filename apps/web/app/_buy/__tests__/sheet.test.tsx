import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import type { ListBuyView } from "@/modules/concierge";
import type { SharedGift, SharedListData } from "@/modules/lists";
import type { BuyDone, BuyEntry, BuyOpened, BuyQuoted, BuyRefused, BuyTarget } from "../actions";

// The Buy sheet and Buy page (mock-ups ALL-196 parts 1 to 5), here over a shared list, the first
// page to use it. The two server actions are faked: actions.test.ts checks them, list-buy-db.test.ts runs the module on the real
// database, and list-buy.spec.ts runs the whole path in a browser (T67).
const router = { refresh: vi.fn(), replace: vi.fn(), push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/modules/lists/actions/claims", () => ({ claimGift: vi.fn(), unclaimGift: vi.fn() }));
vi.mock("server-only", () => ({}));
const startCardAction = vi.fn(async (from: unknown) => (void from, { ok: false as const, error: "unavailable" as const }));
vi.mock("@/app/rounds/actions", () => ({ startCardAction: (from: unknown) => startCardAction(from) }));
// The quote for another ship-to: faked, as the sheet imports it directly. actions.test.ts checks the
// action and list-buy-tax-db.test.ts runs quoteGift on the real database.
const quoteGiftAction = vi.fn<(form: FormData) => Promise<BuyQuoted | BuyRefused>>();
vi.mock("../actions", () => ({ quoteGiftAction: (form: FormData) => quoteGiftAction(form) }));
const { BuySheet } = await import("../sheet");
const { SharedList } = await import("@/modules/lists");

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
  };
});

const TOKEN = "11111111-2222-4333-8444-555555555555";
const gift = (id: string, name: string, claim: SharedGift["claim"] = null): SharedGift => ({
  id,
  name,
  priceCents: 1148,
  imageUrl: null,
  productUrl: `https://www.amazon.com/dp/${id}`,
  asin: null,
  source: "manual",
  addedAt: 0,
  note: null,
  favorite: false,
  claim,
});
const LIST: SharedListData = {
  title: "My list",
  cardEnabled: true,
  ownerName: "Jennifer",
  linkedPerson: { id: "person-1", name: "Jennifer" },
  isOwner: false,
  viewer: { signedIn: true, name: "Aaron" },
  items: [gift("item-1", "Lotus Biscoff Cookie Butter, 2 pack"), gift("item-2", "Cake tester")],
};

const FEE = { label: "GiftsAF fee", pricingNote: "At cost", zincFeeCents: 100, aiCents: 50, runningCents: 25, cardFeeBps: 290, cardFeeFixedCents: 30 };
const occasion = (o: Partial<ListBuyView["occasions"][number]>): ListBuyView["occasions"][number] => ({
  occasionId: "occ-xmas",
  kind: "christmas",
  occasionDate: "2026-12-25",
  roundId: null,
  firstGift: true,
  blocked: null,
  budget: null,
  overBudgetCents: null,
  ...o,
});
function view(o: Partial<ListBuyView> = {}): ListBuyView {
  const occasions = o.occasions ?? [
    occasion({}),
    occasion({
      occasionId: "occ-bday",
      kind: "birthday",
      occasionDate: "2026-12-31",
      roundId: "round-bday",
      firstGift: false,
      budget: { budgetCents: 3000, orderedCents: 2240 },
      overBudgetCents: 754,
    }),
  ];
  return {
    checkId: "check-1",
    gift: {
      source: { kind: "list", listItemId: "item-1" },
      title: "Lotus Biscoff Cookie Butter, 2 pack",
      store: "Amazon",
      imageUrl: null,
      productUrl: "https://www.amazon.com/dp/item-1",
      priced: "live",
      arriveBy: "2026-12-03",
    },
    quote: { priceCents: 1148, shippingCents: 0, taxCents: 92, goodsCents: 1240, feeCents: 274, totalCents: 1514 },
    fee: FEE,
    neverMoreThanCents: 1642,
    occasions,
    occasionId: occasions[0].occasionId,
    budget: occasions[0].budget,
    overBudgetCents: occasions[0].overBudgetCents,
    shipTo: { recipient: { city: "Columbus", state: "OH", shared: false }, buyer: { city: "Dayton", state: "OH" } },
    needsPhone: false,
    ...o,
  };
}
const opened = (v: ListBuyView = view(), blockedText: Record<string, string> = {}): BuyOpened => ({ ok: true, view: v, personName: "Jennifer", blockedText, giftMessageMax: 200 });
const refused = (r: Partial<BuyRefused> & { error: BuyRefused["error"] }): BuyRefused => ({ ok: false, text: `words for ${r.error}`, ...r });

type SetupOptions = {
  check?: BuyOpened | BuyRefused;
  buy?: BuyDone | BuyRefused | Error;
  list?: SharedListData;
  buyable?: string[];
  entry?: BuyEntry;
  occasion?: { id: string; label: string };
  explain?: { text: string; body: ReactNode };
  /** The page offers Claim, as the shared list does (the default here). */
  claimHere?: boolean;
  /** What the page's gifts are; list gifts by default. */
  kind?: BuyTarget["kind"];
};

function setup(o: SetupOptions = {}) {
  const check = vi.fn(async (target: BuyTarget, occasionId: string | undefined, entry: BuyEntry) => (void target, void occasionId, void entry, o.check ?? opened()));
  const buy = vi.fn(async (form: FormData): Promise<BuyDone | BuyRefused> => {
    void form;
    const r = o.buy ?? { ok: true, roundId: "round-xmas", occasion: "christmas", outcome: { orderId: "o1", title: "Cookie butter", status: "ordered", reason: null } };
    if (r instanceof Error) throw r;
    return r;
  });
  const list = o.list ?? LIST;
  render(
    <BuySheet
      personId={o.explain ? null : "person-1"}
      personName="Jennifer"
      gifts={list.items}
      buyable={o.buyable ?? ["item-1", "item-2"]}
      ordered={[]}
      checkAction={check}
      buyAction={buy}
      entry={o.entry ?? "share"}
      backLabel="Jennifer's list"
      returnPath={`/share/${TOKEN}`}
      {...(o.occasion ? { occasion: o.occasion } : {})}
      {...(o.explain ? { explain: o.explain } : {})}
      claimHere={o.claimHere ?? true}
      {...(o.kind ? { kind: o.kind } : {})}
    >
      <SharedList list={list} token={TOKEN} />
    </BuySheet>,
  );
  return { check, buy };
}

const openBuy = () => userEvent.click(screen.getByRole("button", { name: "Buy Lotus Biscoff Cookie Butter, 2 pack" }));
// The Ships to row: a button whose name starts with its label.
const shipsTo = () => screen.getByRole("button", { name: /^Ships to/ });
async function chooseMine() {
  await userEvent.click(shipsTo());
  const dialog = await screen.findByRole("dialog");
  await userEvent.click(within(dialog).getByRole("radio", { name: "My address" }));
  await userEvent.click(within(dialog).getByRole("button", { name: "Done" }));
}
type Typed = { first: string; last: string; line1: string; city: string; state: string; zip: string };
const PORTLAND: Typed = { first: "Jennifer", last: "Rivera", line1: "1 Main St", city: "Portland", state: "OR", zip: "97201" };
async function fillAddress(dialog: HTMLElement, a: Typed = PORTLAND) {
  const w = within(dialog);
  // No pause between keys: seven fields typed key by key outrun the timeout when the suite runs under load.
  const user = userEvent.setup({ delay: null });
  await user.type(w.getByLabelText("First name"), a.first);
  await user.type(w.getByLabelText("Last name"), a.last);
  await user.type(w.getByLabelText("Street address"), a.line1);
  await user.type(w.getByLabelText("City"), a.city);
  await user.selectOptions(w.getByLabelText("State"), a.state);
  await user.type(w.getByLabelText("ZIP code"), a.zip);
  await user.click(w.getByRole("button", { name: "Ship here" }));
}
const sent = (buy: ReturnType<typeof setup>["buy"], call = 0) => Object.fromEntries(buy.mock.calls[call][0] as unknown as Iterable<[string, string]>);

beforeEach(() => {
  vi.clearAllMocks();
  // By default a quote comes back with the figures Buy showed, so the tests that only switch
  // the ship-to read the same Total.
  quoteGiftAction.mockReset();
  quoteGiftAction.mockImplementation(async () => ({ ok: true, quote: view().quote, neverMoreThanCents: view().neverMoreThanCents }));
});
// The page's own words; the list keeps an empty live region for its announcements.
const status = () => screen.getAllByRole("status").find((s) => s.textContent)!;

describe("Buy on an AI idea or a saved gift: the direct buy (ALL-207 AC-7, AC-9)", () => {
  it("a saved-gift page checks the gift as a saved gift, and Buy now sends it back as one", async () => {
    const direct = view({ gift: { ...view().gift, source: { kind: "saved", savedGiftId: "item-1" } } });
    const { check, buy } = setup({ kind: "saved", entry: "saved", check: opened(direct) });
    await openBuy();
    expect(check).toHaveBeenCalledWith({ kind: "saved", personId: "person-1", savedGiftId: "item-1" }, undefined, "saved");
    // Not "From their list": it isn't on one.
    expect(screen.queryByText(/From their list/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(sent(buy)).toMatchObject({ kind: "saved", personId: "person-1", itemId: "item-1", entry: "saved" });
  });

  it("an AI idea page checks the gift as an idea", async () => {
    const { check } = setup({ kind: "idea", entry: "ideas" });
    await openBuy();
    expect(check).toHaveBeenCalledWith({ kind: "idea", personId: "person-1", ideaId: "item-1" }, undefined, "ideas");
  });

  it("a page with both list gifts and AI ideas (Gift ideas) checks each gift as its own kind", async () => {
    // As Gift ideas passes them: list gifts with no kind, AI ideas marked "idea".
    const items = LIST.items.map((g) => (g.id === "item-2" ? { ...g, kind: "idea" as const } : g));
    const { check } = setup({ entry: "ideas", list: { ...LIST, items } });
    await openBuy();
    expect(check).toHaveBeenLastCalledWith({ kind: "list", personId: "person-1", itemId: "item-1" }, undefined, "ideas");
    await userEvent.click(screen.getByRole("button", { name: /^‹/ }));
    await userEvent.click(screen.getByRole("button", { name: "Buy Cake tester" }));
    await waitFor(() => expect(check).toHaveBeenLastCalledWith({ kind: "idea", personId: "person-1", ideaId: "item-2" }, undefined, "ideas"));
  });

  it("a gift that's on their list comes back as the list gift, and Buy now buys that list gift", async () => {
    const onList = view({ gift: { ...view().gift, source: { kind: "list", listItemId: "list-gift-9" } } });
    const { buy } = setup({ kind: "saved", entry: "saved", check: opened(onList) });
    await openBuy();
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(sent(buy)).toMatchObject({ kind: "list", itemId: "list-gift-9", entry: "saved" });
  });
});

describe("Buy on the list (AC-1, AC-3)", () => {
  it("Buy checks the price for that gift and opens the Buy page in place, nothing else", async () => {
    const { check, buy } = setup();
    await openBuy();
    expect(check).toHaveBeenCalledWith({ kind: "list", personId: "person-1", itemId: "item-1" }, undefined, "share");
    expect(screen.getByRole("heading", { name: "Buy this for Jennifer?" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Claim Cake tester" })).toBeNull();
    const cost = screen.getByRole("list", { name: "What it costs" });
    expect(cost).toHaveTextContent("Price, shipping and tax$12.40");
    expect(cost).toHaveTextContent("GiftsAF fee");
    expect(cost).toHaveTextContent("$2.74");
    expect(cost).toHaveTextContent("Total$15.14");
    expect(cost).toHaveTextContent("If Amazon's price changes before we order, we'll never charge more than $16.42.");
    expect(cost).not.toHaveTextContent(/Estimated|About|Most you'll pay/);
    expect(screen.getByText("Amazon · From their list")).toBeVisible();
    expect(screen.getByText(/Arrives by Thu, Dec 3/)).toBeVisible();
    expect(screen.getByText("This counts as Jennifer's Christmas gift. We'll stop Christmas reminders.")).toBeVisible();
    expect(shipsTo()).toHaveTextContent("Jennifer · Columbus, OH");
    expect(screen.getByText("Saved card")).toBeVisible();
    expect(screen.getByRole("note")).toHaveTextContent("This is a real purchase and can't be undone once placed.");
    expect(screen.getByRole("button", { name: "Buy now · $15.14" })).toBeVisible();
    // Where someone commits to a purchase, the Terms and Privacy are a tap away.
    expect(screen.getByText(/By buying you agree to our/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Terms" })).toHaveAttribute("href", "/terms");
    expect(buy).not.toHaveBeenCalled();
  });

  it("Back to the list closes it, with nothing bought", async () => {
    const { buy } = setup();
    await openBuy();
    await userEvent.click(screen.getByRole("button", { name: "‹ Jennifer's list" }));
    expect(screen.queryByRole("heading", { name: "Buy this for Jennifer?" })).toBeNull();
    expect(screen.getByRole("button", { name: "Claim Cake tester" })).toBeVisible();
    expect(buy).not.toHaveBeenCalled();
  });

  it("AC-15: a store Zinc can only check is labelled as priced from their list", async () => {
    const v = view();
    setup({ check: opened({ ...v, gift: { ...v.gift, priced: "list", store: "rei.com" } }) });
    await openBuy();
    expect(screen.getByText("rei.com · Price from their list")).toBeVisible();
  });
});

describe("For: which occasion (AC-4, AC-13)", () => {
  it("lists only the offered occasions, each with its date, and switches the budget line without asking the server", async () => {
    const { check } = setup();
    await openBuy();
    const picker = screen.getByLabelText("For");
    expect(within(picker).getAllByRole("option").map((o) => o.textContent)).toEqual(["Christmas · Fri, Dec 25", "Birthday · Thu, Dec 31"]);
    expect(screen.queryByText(/budget/)).toBeNull();
    await userEvent.selectOptions(picker, "occ-bday");
    expect(screen.getByText("Your $30 birthday budget for Jennifer · $22.40 already ordered · $7.54 over with this one")).toBeVisible();
    expect(screen.getByText("Joins Jennifer's other birthday gift.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Buy anyway · $15.14" })).toBeVisible();
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("Buy now sends the check, the occasion, Ships to and the note; Buy anyway sends over", async () => {
    const { buy } = setup();
    await openBuy();
    await chooseMine();
    await userEvent.click(screen.getByRole("button", { name: /Gift note/ }));
    await userEvent.type(screen.getByLabelText("Gift note (optional)"), "Happy holidays");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(sent(buy)).toEqual({
      kind: "list",
      personId: "person-1",
      itemId: "item-1",
      entry: "share",
      path: `/share/${TOKEN}`,
      occasionId: "occ-xmas",
      checkId: "check-1",
      shownMaxCents: "1642",
      shipTo: "buyer",
      note: "Happy holidays",
    });
  });

  it("AC-15: Buy and Buy now carry the entry point the page gave", async () => {
    const { check, buy } = setup({ entry: "box" });
    await openBuy();
    expect(check).toHaveBeenCalledWith(expect.anything(), undefined, "box");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(sent(buy)).toMatchObject({ entry: "box" });
  });

  it("ALL-207 AC-4, AC-15: Buy in the Going to buy it? box opens the same Buy page, logged as the box", async () => {
    const { check, buy } = setup();
    const row = screen.getByRole("heading", { level: 3, name: "Lotus Biscoff Cookie Butter, 2 pack" }).closest("article") as HTMLElement;
    await userEvent.click(within(row).getByRole("link", { name: /View on/ }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Buy Lotus Biscoff Cookie Butter, 2 pack" }));
    expect(check).toHaveBeenCalledWith({ kind: "list", personId: "person-1", itemId: "item-1" }, undefined, "box");
    expect(screen.getByRole("heading", { name: "Buy this for Jennifer?" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(sent(buy)).toMatchObject({ entry: "box" });
    // The row's own Buy is still the share page's.
    await userEvent.click(screen.getByRole("button", { name: "Buy Cake tester" }));
    expect(check).toHaveBeenLastCalledWith({ kind: "list", personId: "person-1", itemId: "item-2" }, undefined, "share");
  });

  it("over the budget, only Buy anyway buys, and it says so to the server", async () => {
    const { buy } = setup({ buy: refused({ error: "claimed" }) });
    await openBuy();
    await userEvent.selectOptions(screen.getByLabelText("For"), "occ-bday");
    await userEvent.click(screen.getByRole("button", { name: "Buy anyway · $15.14" }));
    expect(sent(buy)).toMatchObject({ occasionId: "occ-bday", over: "1" });
  });

  it("AC-6: an occasion Buy now can't use says why, and offers no Buy now; needs you first links to the round", async () => {
    const v = view({ occasions: [occasion({ blocked: "needs_you", roundId: "round-xmas" })] });
    setup({ check: opened(v, { "occ-xmas": "Jennifer's other Christmas gift needs you first." }) });
    await openBuy();
    expect(status()).toHaveTextContent("Jennifer's other Christmas gift needs you first.");
    expect(screen.getByRole("link", { name: "Review the gift" })).toHaveAttribute("href", "/rounds/round-xmas");
    expect(screen.queryByRole("button", { name: /Buy now|Buy anyway/ })).toBeNull();
  });

  it("AC-2: an occasion asked for is checked first, and named with its reason when it can't take the gift", async () => {
    const v = view({ occasions: [occasion({ blocked: "busy", roundId: "round-xmas" })] });
    const { check } = setup({ check: opened(v, { "occ-xmas": "We're busy with Jennifer's Christmas gift right now. Try again in a few minutes." }), occasion: { id: "occ-xmas", label: "Jennifer's Christmas" } });
    await openBuy();
    expect(check).toHaveBeenCalledWith(expect.anything(), "occ-xmas", "share");
    expect(screen.getByLabelText("For")).toHaveDisplayValue("Christmas · Fri, Dec 25");
    expect(status()).toHaveTextContent("We're busy with Jennifer's Christmas gift right now.");
    expect(screen.queryByText(/Too late for/)).toBeNull();
  });

  it("AC-2: an occasion asked for that isn't offered says it's too late, above the picker of the others", async () => {
    setup({ occasion: { id: "occ-gone", label: "Jennifer's Christmas" } });
    await openBuy();
    const late = screen.getByText("Too late for Jennifer's Christmas.");
    expect(late).toBeVisible();
    expect(late.compareDocumentPosition(screen.getByLabelText("For")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(screen.getByLabelText("For")).getAllByRole("option").map((o) => o.textContent)).toEqual(["Christmas · Fri, Dec 25", "Birthday · Thu, Dec 31"]);
  });
});

describe("the explain view: Buy that can only say why", () => {
  it("shows the caller's words and body with no server call, and closes back to the list", async () => {
    const { check, buy } = setup({ explain: { text: "Add Jennifer to your people to buy this.", body: <p>the add card</p> } });
    await openBuy();
    expect(check).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Buy this for Jennifer?" })).toBeVisible();
    expect(status()).toHaveTextContent("Add Jennifer to your people to buy this.");
    expect(screen.getByText("the add card")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Buy now/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Back to Jennifer's list" }));
    expect(screen.queryByRole("heading", { name: "Buy this for Jennifer?" })).toBeNull();
    expect(check).not.toHaveBeenCalled();
    expect(buy).not.toHaveBeenCalled();
  });
});

describe("refusals: each says why, with the one thing to do next", () => {
  it.each([
    ["limit_user", "You've checked a lot of prices today. Try again tomorrow."],
    ["already_bought", "You've already bought this."],
    ["bad_dates", "Something changed. Reload the page."],
  ] as const)("Buy refused %s shows its words and no Buy now", async (error, text) => {
    setup({ check: refused({ error, text }) });
    await openBuy();
    expect(status()).toHaveTextContent(text);
    expect(screen.queryByRole("button", { name: /Buy now/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Back to Jennifer's list" })).toBeVisible();
  });

  it.each(["bad_form", "not_yours", "bad_dates", "address_changed"] as const)("%s offers Reload, whatever the words", async (error) => {
    setup({ check: refused({ error, text: "words" }) });
    await openBuy();
    expect(screen.getByRole("button", { name: "Reload" })).toBeVisible();
  });

  it("closing a Buy now refusal refreshes the list, which may have changed", async () => {
    setup({ buy: refused({ error: "claimed", text: "Someone else just claimed this." }) });
    await openBuy();
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    router.refresh.mockClear();
    await userEvent.click(screen.getByRole("button", { name: "Back to Jennifer's list" }));
    expect(router.refresh).toHaveBeenCalled();
  });

  it("AC-5: no occasions yet links to add one", async () => {
    setup({ check: refused({ error: "no_occasion", noOccasion: "none", text: "Jennifer has no occasions yet. Add one to buy from this list." }) });
    await openBuy();
    expect(status()).toHaveTextContent("Jennifer has no occasions yet.");
    expect(screen.getByRole("link", { name: "Add an occasion" })).toHaveAttribute("href", "/people/person-1");
  });

  it("AC-15: a store we can't buy from offers the store's page and Claim", async () => {
    setup({ check: refused({ error: "unsupported", text: "We can't buy from this store. Buy it on their site." }) });
    await openBuy();
    expect(screen.getByRole("link", { name: "Open the store's page" })).toHaveAttribute("href", "https://www.amazon.com/dp/item-1");
    await userEvent.click(screen.getByRole("button", { name: "Claim it" }));
    expect(screen.queryByRole("heading", { name: "Buy this for Jennifer?" })).toBeNull();
    expect(screen.getByRole("dialog")).toBeVisible();
  });

  it("a store we can't buy from: on a page with Claim, the page says to claim it here", async () => {
    setup({ check: refused({ error: "unsupported", text: "We can't buy from this store. Buy it on their site." }) });
    await openBuy();
    expect(screen.getByText("Buy it on their site, then claim it here so nobody else does.")).toBeVisible();
  });

  it("a store we can't buy from: on a page without Claim, it never says to claim it here", async () => {
    setup({ check: refused({ error: "unsupported", text: "We can't buy from this store. Buy it on their site." }), claimHere: false });
    await openBuy();
    expect(screen.getByText("Buy it on the store's site instead.")).toBeVisible();
    expect(screen.queryByText(/claim it here/)).toBeNull();
    expect(screen.getByRole("link", { name: "Open the store's page" })).toBeVisible();
  });

  it("a gift the store has nothing new in stock for offers the store's page and Claim, without blaming the store", async () => {
    const text = "Amazon doesn't have this in stock to send right now. Buy it on their site.";
    setup({ check: refused({ error: "out_of_stock", text }) });
    await openBuy();
    expect(screen.getByText(text)).toBeVisible();
    expect(screen.getByText("Then claim it here so nobody else does.")).toBeVisible();
    expect(screen.queryByText(/We can't buy from this store/)).toBeNull();
    expect(screen.getByRole("link", { name: "Open the store's page" })).toHaveAttribute("href", "https://www.amazon.com/dp/item-1");
    expect(screen.getByRole("button", { name: "Claim it" })).toBeVisible();
  });

  it("out of stock on a page without Claim: the store's words only, nothing about claiming", async () => {
    setup({ check: refused({ error: "out_of_stock", text: "Amazon doesn't have this in stock to send right now. Buy it on their site." }), claimHere: false });
    await openBuy();
    expect(screen.queryByText(/claim it here/i)).toBeNull();
    expect(screen.getByRole("link", { name: "Open the store's page" })).toBeVisible();
  });

  it("AC-7: the price rose past the cap: the new figures, Buy at $new on the fresh check", async () => {
    const fresh = view({ checkId: "check-2", quote: { priceCents: 1699, shippingCents: 0, taxCents: 136, goodsCents: 1835, feeCents: 292, totalCents: 2127 }, neverMoreThanCents: 2316 });
    const { buy } = setup({ buy: refused({ error: "price_changed", text: "The price changed. Here's today's.", opened: opened(fresh) }) });
    await openBuy();
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(screen.getByRole("heading", { name: "The price went up" })).toBeVisible();
    const cost = screen.getByRole("list", { name: "What it costs" });
    expect(cost).toHaveTextContent("Was$15.14");
    expect(cost).toHaveTextContent("Now$21.27");
    expect(cost).toHaveTextContent("we'll never charge more than $23.16.");
    expect(screen.getByText("Nothing was bought and your card wasn't charged.")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Buy at $21.27" }));
    expect(sent(buy, 1)).toMatchObject({ checkId: "check-2" });
  });

  it("the new figures keep what the buyer chose: For, Ships to and the gift note", async () => {
    const fresh = view({ checkId: "check-2", occasionId: "occ-bday", quote: { priceCents: 1699, shippingCents: 0, taxCents: 136, goodsCents: 1835, feeCents: 292, totalCents: 2127 } });
    const { buy } = setup({ buy: refused({ error: "price_changed", text: "The price changed. Here's today's.", opened: opened(fresh) }) });
    await openBuy();
    await userEvent.selectOptions(screen.getByLabelText("For"), "occ-bday");
    await chooseMine();
    await userEvent.click(screen.getByRole("button", { name: /Gift note/ }));
    await userEvent.type(screen.getByLabelText("Gift note (optional)"), "Happy birthday");
    await userEvent.click(screen.getByRole("button", { name: "Buy anyway · $15.14" }));
    expect(shipsTo()).toHaveTextContent("You · Dayton, OH");
    expect(screen.getByLabelText("Gift note (optional)")).toHaveValue("Happy birthday");
    await userEvent.click(screen.getByRole("button", { name: "Buy anyway · $21.27" }));
    expect(sent(buy, 1)).toMatchObject({ checkId: "check-2", occasionId: "occ-bday", shipTo: "buyer", note: "Happy birthday" });
  });

  it("the price went up: says which occasion it's for", async () => {
    setup({ buy: refused({ error: "price_changed", text: "The price changed. Here's today's.", opened: opened(view({ checkId: "check-2" })) }) });
    await openBuy();
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(screen.getByText("Amazon · For Christmas")).toBeVisible();
  });

  it("the gift changed on their list: the new one, with its words", async () => {
    setup({ buy: refused({ error: "changed", text: "This gift changed on Jennifer's list. Here's the new one.", opened: opened(view({ checkId: "check-3" })) }) });
    await openBuy();
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(screen.getByRole("alert")).toHaveTextContent("This gift changed on Jennifer's list. Here's the new one.");
    expect(screen.getByRole("button", { name: "Buy now · $15.14" })).toBeVisible();
  });

  it.each([
    ["needs_you", "Jennifer's other Christmas gift needs you first.", { roundId: "round-xmas" }],
    ["replaced", "Pick another occasion.", {}],
    ["already_bought", "You've already bought this.", {}],
  ] as const)("Buy now refused %s: its words, and no second Buy now on a spent check", async (error, text, extra) => {
    setup({ buy: refused({ error, text, ...extra }) });
    await openBuy();
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(status()).toHaveTextContent(text);
    expect(screen.queryByRole("button", { name: /Buy now/ })).toBeNull();
    if (error === "needs_you") expect(screen.getByRole("link", { name: "Review the gift" })).toHaveAttribute("href", "/rounds/round-xmas");
  });

  it("a thrown Buy now never says try again: something may have been bought", async () => {
    setup({ buy: new Error("network") });
    await openBuy();
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Check Gifts in progress before trying again.");
  });
});

// Typing an address is the slowest thing these tests do, so they get longer than the default.
describe("Ships to: the row and Where should it go?", { timeout: 15_000 }, () => {
  const none = (buyer: ListBuyView["shipTo"]["buyer"] = { city: "Dayton", state: "OH" }) => opened(view({ shipTo: { recipient: null, buyer } }));

  it.each([
    ["even when I have one", { city: "Dayton", state: "OH" }],
    ["and I have none", null],
  ] as const)("AC-1, AC-1b: with no address Ships to reads Add Jennifer's address, %s", async (_, buyer) => {
    setup({ check: none(buyer) });
    await openBuy();
    expect(shipsTo()).toHaveTextContent("Add Jennifer's address");
    expect(screen.queryByRole("combobox", { name: "Ships to" })).toBeNull();
  });

  it("AC-2: the row or Buy now opens Where should it go? on Jennifer's address with its form; no action is called and the note stays", async () => {
    const { buy } = setup({ check: none() });
    await openBuy();
    await userEvent.click(screen.getByRole("button", { name: /Gift note/ }));
    await userEvent.type(screen.getByLabelText("Gift note (optional)"), "Happy holidays");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    let dialog = await screen.findByRole("dialog", { name: "Where should it go?" });
    expect(within(dialog).getByRole("radio", { name: "Jennifer's address" })).toBeChecked();
    expect(dialog).toHaveTextContent("Jennifer doesn't have an address yet. Add it once and we'll remember it.");
    expect(dialog).toHaveTextContent("We'll save this as Jennifer's address when you buy");
    expect(within(dialog).getByLabelText("Street address")).toBeVisible();
    expect(buy).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByLabelText("Gift note (optional)")).toHaveValue("Happy holidays");
    expect(screen.getByLabelText("For")).toHaveDisplayValue("Christmas · Fri, Dec 25");
    await userEvent.click(shipsTo());
    dialog = await screen.findByRole("dialog", { name: "Where should it go?" });
    expect(within(dialog).getByLabelText("Street address")).toBeVisible();
    expect(buy).not.toHaveBeenCalled();
  });

  it("AC-3: Ship here fills the row and Buy now sends the typed address", async () => {
    const { buy } = setup({ check: none() });
    await openBuy();
    await userEvent.click(shipsTo());
    await fillAddress(await screen.findByRole("dialog"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(shipsTo()).toHaveTextContent("Jennifer · Portland, OR");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(sent(buy)).toMatchObject({ shipTo: "recipient", firstName: "Jennifer", lastName: "Rivera", line1: "1 Main St", city: "Portland", state: "OR", zip: "97201" });
  });

  it("AC-4: My address typed with none in Settings ships to me and says it will be saved", async () => {
    const { buy } = setup({ check: none(null) });
    await openBuy();
    await userEvent.click(shipsTo());
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("radio", { name: "My address" }));
    expect(dialog).toHaveTextContent("You don't have an address saved yet. Add it once and we'll remember it.");
    expect(dialog).toHaveTextContent("We'll save this as your address in Settings when you buy");
    await fillAddress(dialog, { ...PORTLAND, first: "Aaron", city: "Salem" });
    expect(shipsTo()).toHaveTextContent("You · Salem, OR");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(sent(buy)).toMatchObject({ shipTo: "buyer", firstName: "Aaron", line1: "1 Main St", city: "Salem" });
  });

  it("AC-4b: with an address on file the same row and dialog show, two choices and Done, no form", async () => {
    const { buy } = setup();
    await openBuy();
    expect(shipsTo()).toHaveTextContent("Jennifer · Columbus, OH");
    await userEvent.click(shipsTo());
    const dialog = await screen.findByRole("dialog", { name: "Where should it go?" });
    expect(within(dialog).getAllByRole("radio").map((r) => r.getAttribute("aria-label"))).toEqual(["Jennifer's address", "My address"]);
    expect(within(dialog).queryByText("Another address")).toBeNull();
    expect(within(dialog).queryByLabelText("Street address")).toBeNull();
    expect(dialog).toHaveTextContent("Dayton, OH · from Settings");
    await userEvent.click(within(dialog).getByRole("radio", { name: "My address" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(shipsTo()).toHaveTextContent("You · Dayton, OH");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(sent(buy)).toMatchObject({ shipTo: "buyer" });
    expect(sent(buy)).not.toHaveProperty("line1");
  });

  it("AC-4b: a shared address reads Shared through their list and never shows its form", async () => {
    setup({ check: opened(view({ shipTo: { recipient: { city: "Columbus", state: "OH", shared: true }, buyer: null } })) });
    await openBuy();
    await userEvent.click(shipsTo());
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Shared through their list · Columbus, OH");
    expect(within(dialog).queryByLabelText("Street address")).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Done" })).toBeVisible();
  });

  it("AC-5, AC-11: no_address from Buy now reopens the dialog on that form and keeps the note", async () => {
    const { buy } = setup({ buy: refused({ error: "no_address", text: "Add Jennifer's address to buy this." }) });
    await openBuy();
    await userEvent.click(screen.getByRole("button", { name: /Gift note/ }));
    await userEvent.type(screen.getByLabelText("Gift note (optional)"), "Happy holidays");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    const dialog = await screen.findByRole("dialog", { name: "Where should it go?" });
    expect(within(dialog).getByRole("radio", { name: "Jennifer's address" })).toBeChecked();
    expect(within(dialog).getByLabelText("Street address")).toBeVisible();
    expect(screen.queryByRole("link", { name: "Add Jennifer's address" })).toBeNull();
    await fillAddress(dialog);
    expect(screen.getByRole("heading", { name: "Buy this for Jennifer?" })).toBeVisible();
    expect(screen.getByLabelText("Gift note (optional)")).toHaveValue("Happy holidays");
    await waitFor(() => expect(screen.getByRole("button", { name: "Buy now · $15.14" })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(sent(buy, 1)).toMatchObject({ shipTo: "recipient", line1: "1 Main St", note: "Happy holidays" });
  });

  it("AC-5: no_address for My address reopens the dialog on my form", async () => {
    setup({ buy: refused({ error: "no_address", text: "Add your address to buy this." }) });
    await openBuy();
    await chooseMine();
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("radio", { name: "My address" })).toBeChecked();
    expect(within(dialog).getByLabelText("Street address")).toBeVisible();
  });

  it.each([
    ["price_changed", true],
    ["changed", true],
    ["bad_phone", false],
  ] as const)("AC-11: %s keeps the typed address", async (error, fresh) => {
    const v = view({ checkId: "check-2", shipTo: { recipient: null, buyer: null } });
    const { buy } = setup({ check: none(null), buy: refused({ error, text: `words for ${error}`, ...(fresh ? { opened: opened(v) } : {}) }) });
    await openBuy();
    await userEvent.click(shipsTo());
    await fillAddress(await screen.findByRole("dialog"));
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    // The refusal has landed, so Buy now is no longer pending.
    if (error === "price_changed") await screen.findByRole("heading", { name: "The price went up" });
    else await screen.findByText(`words for ${error}`);
    expect(shipsTo()).toHaveTextContent("Jennifer · Portland, OR");
    await waitFor(() => expect(screen.getByRole("button", { name: /^Buy (now|at)/ })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: /^Buy (now|at)/ }));
    expect(sent(buy, 1)).toMatchObject({ shipTo: "recipient", line1: "1 Main St", city: "Portland" });
  });
});

// Every ship-to change asks the server for the figures there, as the round's Buy page does (T116).
describe("re-pricing at the ship-to", { timeout: 15_000 }, () => {
  const NEW_YORK: Typed = { ...PORTLAND, city: "New York", state: "NY", zip: "10001" };
  // $11.48 at New York: tax $1.10, so $12.58 and $15.34 with the fee.
  const NY_QUOTE: BuyQuoted = { ok: true, quote: { priceCents: 1148, shippingCents: 0, taxCents: 110, goodsCents: 1258, feeCents: 276, totalCents: 1534 }, neverMoreThanCents: 1660 };
  const ME_QUOTE: BuyQuoted = { ok: true, quote: { priceCents: 1148, shippingCents: 0, taxCents: 0, goodsCents: 1148, feeCents: 264, totalCents: 1412 }, neverMoreThanCents: 1530 };
  const quoteSent = (call = 0) => Object.fromEntries(quoteGiftAction.mock.calls[call][0] as unknown as Iterable<[string, string]>);
  const none = () => opened(view({ shipTo: { recipient: null, buyer: null } }));
  /** A quote that answers only when told to. */
  function held(r: BuyQuoted | BuyRefused) {
    let answer = () => {};
    quoteGiftAction.mockImplementationOnce(() => new Promise((ok) => (answer = () => ok(r))));
    return () => answer();
  }

  it("Ship here quotes once and shows the new Total (AC-13)", async () => {
    const answer = held(NY_QUOTE);
    const { buy } = setup({ check: none() });
    await openBuy();
    await userEvent.click(shipsTo());
    await fillAddress(await screen.findByRole("dialog"), NEW_YORK);
    expect(quoteGiftAction).toHaveBeenCalledTimes(1);
    expect(quoteSent()).toEqual({
      kind: "list",
      personId: "person-1",
      itemId: "item-1",
      checkId: "check-1",
      shipTo: "recipient",
      firstName: "Jennifer",
      lastName: "Rivera",
      line1: "1 Main St",
      line2: "",
      city: "New York",
      state: "NY",
      zip: "10001",
    });
    // Buy now waits for the figures for where it now goes.
    expect(screen.getByRole("button", { name: /^Buy now/ })).toBeDisabled();
    answer();
    await waitFor(() => expect(screen.getByRole("button", { name: "Buy now · $15.34" })).toBeEnabled());
    const cost = screen.getByRole("list", { name: "What it costs" });
    expect(cost).toHaveTextContent("Price, shipping and tax$12.58");
    expect(cost).toHaveTextContent("Total$15.34");
    expect(cost).toHaveTextContent("we'll never charge more than $16.60.");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.34" }));
    expect(sent(buy)).toMatchObject({ checkId: "check-1", shownMaxCents: "1660", shipTo: "recipient", city: "New York" });
    expect(quoteGiftAction).toHaveBeenCalledTimes(1);
  });

  it("switching to My address and back quotes each time (AC-13b)", async () => {
    quoteGiftAction.mockResolvedValueOnce(ME_QUOTE).mockResolvedValueOnce(NY_QUOTE);
    setup();
    await openBuy();
    await chooseMine();
    expect(quoteSent(0)).toMatchObject({ shipTo: "buyer", checkId: "check-1" });
    expect(quoteSent(0)).not.toHaveProperty("line1");
    expect(await screen.findByRole("button", { name: "Buy now · $14.12" })).toBeVisible();
    await userEvent.click(shipsTo());
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("radio", { name: "Jennifer's address" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(quoteSent(1)).toMatchObject({ shipTo: "recipient" });
    expect(await screen.findByRole("button", { name: "Buy now · $15.34" })).toBeVisible();
    expect(quoteGiftAction).toHaveBeenCalledTimes(2);
  });

  it("only the latest quote's figures count", async () => {
    const first = held(ME_QUOTE);
    const second = held(NY_QUOTE);
    setup();
    await openBuy();
    await chooseMine();
    await userEvent.click(shipsTo());
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("radio", { name: "Jennifer's address" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    second();
    await screen.findByRole("button", { name: "Buy now · $15.34" });
    first();
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByRole("button", { name: "Buy now · $15.34" })).toBeEnabled();
  });

  it("Buy now sends the M the page shows", async () => {
    const { buy } = setup();
    await openBuy();
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(sent(buy)).toMatchObject({ shownMaxCents: "1642" });
    expect(quoteGiftAction).not.toHaveBeenCalled();
  });

  it("a quote over the budget shows Buy anyway, for whichever occasion is picked (AC-15)", async () => {
    // Christmas: $15.00 with nothing ordered, so $15.14 fits and $15.34 is 34¢ over. Birthday: as budgetLine works it out.
    const v = view({
      occasions: [
        occasion({ budget: { budgetCents: 1500, orderedCents: 0 }, overBudgetCents: 14 }),
        occasion({ occasionId: "occ-bday", kind: "birthday", occasionDate: "2026-12-31", roundId: "round-bday", firstGift: false, budget: { budgetCents: 3000, orderedCents: 2240 }, overBudgetCents: 754 }),
      ],
    });
    quoteGiftAction.mockResolvedValueOnce(NY_QUOTE);
    const { buy } = setup({ check: opened(v) });
    await openBuy();
    expect(screen.getByText("Your $15 Christmas budget for Jennifer · $0.14 over with this one")).toBeVisible();
    await chooseMine();
    expect(await screen.findByText("Your $15 Christmas budget for Jennifer · $0.34 over with this one")).toBeVisible();
    await userEvent.selectOptions(screen.getByLabelText("For"), "occ-bday");
    expect(screen.getByText("Your $30 birthday budget for Jennifer · $22.40 already ordered · $7.74 over with this one")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Buy anyway · $15.34" }));
    expect(sent(buy)).toMatchObject({ occasionId: "occ-bday", over: "1", shownMaxCents: "1660" });
  });

  it("a quote under the budget drops Buy anyway", async () => {
    const v = view({ occasions: [occasion({ budget: { budgetCents: 1500, orderedCents: 0 }, overBudgetCents: 14 })] });
    quoteGiftAction.mockResolvedValueOnce(ME_QUOTE);
    const { buy } = setup({ check: opened(v) });
    await openBuy();
    await chooseMine();
    await userEvent.click(await screen.findByRole("button", { name: "Buy now · $14.12" }));
    expect(sent(buy)).not.toHaveProperty("over");
  });

  it("after price_changed, the quoted figures are cleared and the next quote uses the fresh check", async () => {
    const fresh = view({ checkId: "check-2", quote: { priceCents: 1699, shippingCents: 0, taxCents: 136, goodsCents: 1835, feeCents: 292, totalCents: 2127 }, neverMoreThanCents: 2316 });
    quoteGiftAction.mockResolvedValueOnce(ME_QUOTE);
    const { buy } = setup({ buy: refused({ error: "price_changed", text: "The price changed. Here's today's.", opened: opened(fresh) }) });
    await openBuy();
    await chooseMine();
    await userEvent.click(await screen.findByRole("button", { name: "Buy now · $14.12" }));
    expect(sent(buy)).toMatchObject({ checkId: "check-1", shownMaxCents: "1530" });
    // The fresh view's figures, not the quote's; Was is the Total the page showed.
    const cost = screen.getByRole("list", { name: "What it costs" });
    expect(cost).toHaveTextContent("Was$14.12");
    expect(cost).toHaveTextContent("Now$21.27");
    await userEvent.click(screen.getByRole("button", { name: "Buy at $21.27" }));
    expect(sent(buy, 1)).toMatchObject({ checkId: "check-2", shownMaxCents: "2316" });
    // A new ship-to quotes on the fresh check, and its figures replace "The price went up".
    quoteGiftAction.mockResolvedValueOnce(NY_QUOTE);
    await userEvent.click(shipsTo());
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("radio", { name: "Jennifer's address" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(quoteSent(1)).toMatchObject({ checkId: "check-2", shipTo: "recipient" });
    expect(await screen.findByRole("button", { name: "Buy now · $15.34" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "The price went up" })).toBeNull();
  });

  it("after needs_confirmation, the next quote uses the fresh check and clears the over-budget words", async () => {
    const fresh = view({ checkId: "check-2", quote: { priceCents: 1699, shippingCents: 0, taxCents: 136, goodsCents: 1835, feeCents: 292, totalCents: 2127 }, neverMoreThanCents: 2316 });
    const { buy } = setup({ buy: refused({ error: "needs_confirmation", text: "This is over Jennifer's budget. Tap Buy anyway to buy it.", opened: opened(fresh) }) });
    await openBuy();
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(screen.getByRole("alert")).toHaveTextContent("This is over Jennifer's budget.");
    // A new quote clears the over-budget words about the last place.
    quoteGiftAction.mockResolvedValueOnce(ME_QUOTE);
    await chooseMine();
    expect(quoteSent(0)).toMatchObject({ checkId: "check-2" });
    await screen.findByRole("button", { name: "Buy now · $14.12" });
    expect(screen.queryByRole("alert")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $14.12" }));
    expect(sent(buy, 1)).toMatchObject({ checkId: "check-2", shownMaxCents: "1530" });
  });

  it("shown_changed: the check holds another place's cap, so the page says so, quotes its ship-to again, and keeps its choices", async () => {
    quoteGiftAction.mockResolvedValueOnce(ME_QUOTE).mockResolvedValueOnce(ME_QUOTE);
    const words = "The price for where it ships changed. Check the total, then tap Buy now again.";
    const { buy } = setup({ buy: refused({ error: "shown_changed", text: words }) });
    await openBuy();
    await chooseMine();
    await userEvent.click(await screen.findByRole("button", { name: "Buy now · $14.12" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(words);
    await waitFor(() => expect(quoteGiftAction).toHaveBeenCalledTimes(2));
    expect(quoteSent(1)).toMatchObject({ checkId: "check-1", shipTo: "buyer" });
    expect(await screen.findByRole("button", { name: "Buy now · $14.12" })).toBeEnabled();
    expect(screen.getByRole("alert")).toHaveTextContent(words);
    expect(buy).toHaveBeenCalledTimes(1);
  });

  it("a refused quote shows its words, and Buy now stays off: the figures shown are for the last place", async () => {
    quoteGiftAction.mockResolvedValueOnce(ME_QUOTE).mockResolvedValueOnce(refused({ error: "address_changed", text: "Something changed. Reload the page." }));
    const { buy } = setup();
    await openBuy();
    await chooseMine();
    await screen.findByRole("button", { name: "Buy now · $14.12" });
    await userEvent.click(shipsTo());
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("radio", { name: "Jennifer's address" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Something changed. Reload the page.");
    await waitFor(() => expect(quoteGiftAction).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("button", { name: /^Buy now/ })).toBeDisabled();
    expect(buy).not.toHaveBeenCalled();
  });

  it("a quote that fails to come back says try again, keeps Buy now off, and Try again re-prices and turns it back on", async () => {
    quoteGiftAction.mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce(ME_QUOTE);
    setup();
    await openBuy();
    await chooseMine();
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't price it for that address just now. Try again.");
    expect(screen.getByRole("button", { name: /^Buy now/ })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(quoteSent(1)).toMatchObject({ shipTo: "buyer" });
    expect(await screen.findByRole("button", { name: "Buy now · $14.12" })).toBeEnabled();
  });
});

// Saving a card doesn't ask for a phone (ALL-193): the Buy page asks, as the round's Buy page does.
describe("the phone and the card", () => {
  it("no phone saved: the Buy page asks for it, and Buy now sends it", async () => {
    const { buy } = setup({ check: opened(view({ needsPhone: true })) });
    await openBuy();
    await userEvent.type(screen.getByLabelText("Your phone"), "(555) 123-4567");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(sent(buy)).toMatchObject({ phone: "(555) 123-4567" });
  });

  it("with a phone saved, it isn't asked for or sent", async () => {
    const { buy } = setup();
    await openBuy();
    expect(screen.queryByLabelText("Your phone")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(sent(buy)).not.toHaveProperty("phone");
  });

  it.each(["bad_phone", "no_phone", "gift_message_too_long"] as const)("%s keeps the Buy page, with its words, to fix and try again", async (error) => {
    const { buy } = setup({ check: opened(view({ needsPhone: true })), buy: refused({ error, text: `words for ${error}` }) });
    await openBuy();
    await userEvent.type(screen.getByLabelText("Your phone"), "12");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(screen.getByRole("alert")).toHaveTextContent(`words for ${error}`);
    expect(screen.getByLabelText("Your phone")).toHaveValue("12");
    // The words can show before Buy now stops being pending.
    await waitFor(() => expect(screen.getByRole("button", { name: "Buy now · $15.14" })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(buy).toHaveBeenCalledTimes(2);
  });

  it("no phone any more (cleared in another tab): the page asks for it, keeping Ships to and the note", async () => {
    const { buy } = setup({ buy: refused({ error: "no_phone", text: "Add your phone." }) });
    await openBuy();
    expect(screen.queryByLabelText("Your phone")).toBeNull();
    await chooseMine();
    await userEvent.click(screen.getByRole("button", { name: /Gift note/ }));
    await userEvent.type(screen.getByLabelText("Gift note (optional)"), "Happy holidays");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Add your phone.");
    await userEvent.type(screen.getByLabelText("Your phone"), "(555) 123-4567");
    expect(shipsTo()).toHaveTextContent("You · Dayton, OH");
    expect(screen.getByLabelText("Gift note (optional)")).toHaveValue("Happy holidays");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(sent(buy, 1)).toMatchObject({ phone: "(555) 123-4567", shipTo: "buyer", note: "Happy holidays" });
  });

  it("no card any more: Add a card, which comes back to the person's page", async () => {
    setup({ check: refused({ error: "no_card", text: "Add a card to buy this." }) });
    await openBuy();
    await userEvent.click(screen.getByRole("button", { name: "Add a card" }));
    expect(startCardAction).toHaveBeenCalledWith({ kind: "person", personId: "person-1" });
  });

  it("Change on the saved card comes back to the person's page too", async () => {
    setup();
    await openBuy();
    await userEvent.click(screen.getByRole("button", { name: "Change card" }));
    expect(startCardAction).toHaveBeenCalledWith({ kind: "person", personId: "person-1" });
  });
});

describe("after Buy now (AC-14a)", () => {
  it("back on the list: one line linking to Gifts in progress, and the gift claimed by you, ordered", async () => {
    setup();
    await openBuy();
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(screen.queryByRole("heading", { name: "Buy this for Jennifer?" })).toBeNull();
    expect(screen.getByText(/Ordered for Jennifer's Christmas\./)).toBeVisible();
    expect(screen.getByRole("link", { name: "See it in Gifts in progress" })).toHaveAttribute("href", "/gifts");
    expect(screen.getByText("Claimed by you · Ordered")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Buy Lotus Biscoff Cookie Butter, 2 pack" })).toBeNull();
    expect(router.refresh).toHaveBeenCalled();
  });

  it("a gift that's held or failed says so and links to its page", async () => {
    setup({ buy: { ok: true, roundId: "round-xmas", occasion: "christmas", outcome: { orderId: "o1", title: "Cookie butter", status: "failed", reason: "out_of_stock" } } });
    await openBuy();
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(screen.getByText(/It isn't available any more/)).toBeVisible();
    expect(screen.getByRole("link", { name: "See the gift" })).toHaveAttribute("href", "/rounds/round-xmas");
  });

  it("ALL-177 AC-5: a phone the store refused says to check it, and links to Settings", async () => {
    setup({ buy: { ok: true, roundId: "round-xmas", occasion: "christmas", outcome: { orderId: "o1", title: "Cookie butter", status: "failed", reason: "invalid_phone_number" } } });
    await openBuy();
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $15.14" }));
    expect(screen.getByText(/Check your phone number in Settings\. The store couldn't use your phone number, so nothing was bought\./)).toBeVisible();
    expect(screen.getByRole("link", { name: "Fix your phone in Settings" })).toHaveAttribute("href", "/settings/paying");
    expect(screen.getByRole("link", { name: "See the gift" })).toHaveAttribute("href", "/rounds/round-xmas");
  });
});
