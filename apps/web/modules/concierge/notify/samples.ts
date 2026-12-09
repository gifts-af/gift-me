import { buildHealthEmail } from "../health/email";
import { checkFailedReport, type HealthReport, type Problem } from "../health/report";
import { type MorningPart, type NotificationKind, type RenderedEmail, SAMPLE_DATA, TEMPLATES, renderMorning } from "./templates";

export type SampleEmail = { name: string; email: RenderedEmail };

// Typed loosely: the table is keyed per kind, the loop is generic.
type AnyTemplate = (data: unknown, links: unknown) => RenderedEmail;

function linksTo<T extends object>(links: T, link: string): T {
  return Object.fromEntries(Object.keys(links).map((k) => [k, link])) as T;
}

/**
 * One rendered sample of every email, with every button pointing at `link`.
 * Heads-up comes in both modes. Used by the phone-check scripts (ALL-23, ALL-60).
 */
export function sampleEmails(link: string): SampleEmail[] {
  const list: SampleEmail[] = [];
  const add = (name: string, kind: NotificationKind, data: unknown, links: object) =>
    list.push({ name, email: (TEMPLATES[kind] as AnyTemplate)(withLinks(data, link), linksTo(links, link)) });
  for (const kind of Object.keys(SAMPLE_DATA) as NotificationKind[]) {
    const { data, links } = SAMPLE_DATA[kind];
    if (kind === "heads_up") {
      const base = SAMPLE_DATA.heads_up.data;
      const autoBuy = { ...base, mode: "auto_buy", autoBuyIdea: base.ideas[0].title, autoBuyDate: "Tuesday, March 10" };
      add("heads_up-reminder", kind, base, links);
      add("heads_up-auto_buy", kind, autoBuy, { ...links, skip: link });
      const overBudget = [...base.ideas.slice(0, 2), { title: "Espresso machine", price: "$95", overBudget: true, arriveBy: "Mar 6", store: "Amazon", reason: "Mentioned wanting good coffee." }];
      add("heads_up-over_budget", kind, { ...base, ideas: overBudget }, links);
      add("heads_up-restored", kind, { ...base, restored: "none" }, links);
      add("heads_up-restored_failed", kind, { ...base, restored: "failed" }, links);
      add("heads_up-ask_address", kind, { ...base, askAddress: true }, links);
      continue;
    }
    add(kind, kind, data, links);
    if (kind === "reminder") add("reminder-questions", kind, { ...SAMPLE_DATA.reminder.data, questions: 3 }, { ...links, questions: link });
    if (kind === "skipped") {
      add("skipped-held", kind, { ...SAMPLE_DATA.skipped.data, held: true }, links);
      const partial = { cancelled: ["Linen apron"], onItsWay: ["Le Creuset mug set"], coming: true };
      add("skipped-partial", kind, { ...SAMPLE_DATA.skipped.data, held: true, partial }, links);
    }
    // Paid by card (the card payments mock-ups, part 6).
    if (kind === "ordered") {
      const charge = { goodsText: "$22.59", feeText: "$3.05", totalText: "$25.64" };
      const [g] = SAMPLE_DATA.ordered.data.gifts;
      add("ordered-card", kind, { ...SAMPLE_DATA.ordered.data, gifts: [{ ...g, charge }] }, links);
      // ALL-219: two gifts of a round placed in one run.
      const apron = { giftTitle: "Linen apron", cityText: "Dayton", charge: { goodsText: "$18.00", feeText: "$2.90", totalText: "$20.90" } };
      add("ordered-several", kind, { ...SAMPLE_DATA.ordered.data, gifts: [{ ...g, charge }, apron] }, links);
    }
    // ALL-219: two gifts of a round shipped together, one of them split and one expected late.
    if (kind === "gift_shipped") {
      const [g] = SAMPLE_DATA.gift_shipped.data.gifts;
      const lamp = {
        giftTitle: "Reading lamp",
        packages: [{ carrierText: "USPS", trackUrl: "https://tools.usps.com/x" }, { carrierText: "FedEx", trackUrl: "https://www.fedex.com/x" }],
        expectedText: "Monday, March 16",
        late: true,
      };
      add("gift_shipped-several", kind, { ...SAMPLE_DATA.gift_shipped.data, gifts: [g, lamp] }, links);
    }
    if (kind === "needs_attention") {
      add("needs_attention-card_needed", kind, { ...SAMPLE_DATA.needs_attention.data, cardNeeded: { saved: false, paused: true } }, links);
      add("needs_attention-card_needed_saved", kind, { ...SAMPLE_DATA.needs_attention.data, cardNeeded: { saved: true, paused: false } }, links);
    }
    if (kind === "hold_setup") add("hold_setup-card", kind, { ...SAMPLE_DATA.hold_setup.data, card: true }, links);
    if (kind === "store_cancelled_late") {
      const [g] = SAMPLE_DATA.store_cancelled_late.data.gifts;
      add("store_cancelled_late-card", kind, { ...SAMPLE_DATA.store_cancelled_late.data, gifts: [{ title: g.title, store: g.store, card: { totalText: "$25.64" } }] }, links);
    }
    if (kind === "out_of_stock") add("out_of_stock-partial", kind, { ...SAMPLE_DATA.out_of_stock.data, ordering: ["Linen apron"] }, links);
    if (kind === "failed_late") {
      add("failed_late-partial", kind, { ...SAMPLE_DATA.failed_late.data, onItsWay: ["Linen apron"] }, links);
      const two = [
        { title: "Le Creuset mug set", detail: "The price went up more than you allowed for." },
        { title: "Linen apron", detail: "It isn't available to buy any more." },
      ];
      add("failed_late-card", kind, { ...SAMPLE_DATA.failed_late.data, failed: [{ title: "Le Creuset mug set" }], card: true }, links);
      add("failed_late-several", kind, { ...SAMPLE_DATA.failed_late.data, failed: two, onItsWay: ["Cast-iron herb planter"] }, links);
    }
    if (kind === "reaction_prompt") {
      const [first] = SAMPLE_DATA.reaction_prompt.data.rounds;
      const dad = { personName: "Dad", occasion: "anniversary", dateText: "Monday, March 16", gifts: [{ title: "Tea sampler" }] };
      const third = { loved2: link, liked2: link, meh2: link, returned2: link };
      add("reaction_prompt-several", kind, { rounds: [first, dad] }, { ...links, ...third });
    }
    if (kind === "no_ideas") {
      add("no_ideas-again", kind, { ...SAMPLE_DATA.no_ideas.data, again: true }, links);
      add("no_ideas-spent", kind, { ...SAMPLE_DATA.no_ideas.data, spent: true }, links);
      add("no_ideas-too_late", kind, { ...SAMPLE_DATA.no_ideas.data, tooLate: true }, {});
    }
  }
  // T129: one email a morning, the mock-up's data (layout A), and one with two picks.
  const morning = (name: string, parts: MorningPart[]) =>
    list.push({ name, email: renderMorning(parts.map((p) => ({ ...p, links: linksTo(p.links, link) }) as MorningPart)) });
  morning("morning", MORNING_SAMPLE);
  morning("morning-two-picks", [{ ...MORNING_SAMPLE[0], kind: "final_notice", data: { ...MORNING_SAMPLE[0].data, personName: "Ann", orderByText: "Tue, Dec 15" } } as MorningPart, ...MORNING_SAMPLE]);
  list.push(...healthSamples(link));
  return list;
}

const XMAS = { occasion: "Christmas", dateText: "Fri, Dec 25" };
const skippedPart = (personName: string): MorningPart => ({
  kind: "skipped",
  data: { personName, ...XMAS },
  links: { open: `https://example.com/a/skipped-${personName.toLowerCase()}` },
});

/** The morning mock-up's data: a reminder for Jimmy, and Katie, Callie, Mom and Eric skipped. */
export const MORNING_SAMPLE: MorningPart[] = [
  {
    kind: "reminder",
    data: {
      personName: "Jimmy",
      ...XMAS,
      ideas: [
        { title: "Lego Technic race car", price: "$49", arriveBy: "Dec 21", store: "Amazon", reason: "Builds a new set every winter." },
        { title: "Wireless earbuds", price: "$59", arriveBy: "Dec 20", store: "Amazon", reason: "Lost his last pair at practice." },
        { title: "Graphic novel box set", price: "$38", arriveBy: "Dec 22", store: "Walmart", reason: "On his list." },
      ],
    },
    links: {
      choose: "https://example.com/rounds/jimmy",
      buy0: "https://example.com/rounds/jimmy/buy?ideas=i0",
      buy1: "https://example.com/rounds/jimmy/buy?ideas=i1",
      buy2: "https://example.com/rounds/jimmy/buy?ideas=i2",
    },
  },
  ...["Katie", "Callie", "Mom", "Eric"].map(skippedPart),
];

// The owner's health emails: every problem kind once, the Monday all-clear, and a check that couldn't run. Their
// runbook links lose their section anchor so they point at `link` like every other sample's buttons.
function healthSamples(link: string): SampleEmail[] {
  const id = (n: string) => `00000000-0000-0000-0000-${n.padStart(12, "0")}`;
  const ref = (n: string) => ({ roundId: id(n), userId: id("1") });
  const problems: Problem[] = [
    { kind: "db_down" },
    { kind: "tick_missed", detail: { lastOkFinishedAt: "2026-03-09T10:04:00Z" } },
    { kind: "no_credit", detail: { noCreditRuns: 1 }, waiting: [{ roundId: id("2"), userId: id("1"), shipByDeadline: "2026-03-12" }] },
    { kind: "ideas_failed", detail: { runs: 2 } },
    { kind: "tick_failed", detail: { roundsFailed: 2, fanoutFailed: 1 } },
    { kind: "stuck_round", ids: ref("3"), detail: { attempts: 3 } },
    { kind: "unconfirmed", ids: { ...ref("4"), orderId: id("40") } },
    { kind: "placing", ids: { ...ref("5"), orderId: id("50") } },
    { kind: "held_zinc", ids: { ...ref("6"), orderId: id("60") }, detail: { holdReason: "retry" } },
    { kind: "ideas_not_configured", detail: { missing: "AI Gateway" } },
    { kind: "vendor_failed", detail: { vendor: "AI Gateway" } },
    { kind: "credit_low", detail: { balanceCents: 320, lowCents: 500 } },
    { kind: "zinc_low", detail: { balanceCents: 210, lowCents: 500 } },
    { kind: "deadline_close", ids: ref("7"), detail: { reason: "address", shipByDeadline: "2026-03-14" } },
    { kind: "over_max_charge", ids: { ...ref("8"), orderId: id("80") }, detail: { chargeCents: 2565, maxChargeCents: 2564, days: 7 } },
    {
      kind: "card_hold_old",
      ids: { ...ref("9"), orderId: id("90") },
      detail: { status: "unconfirmed", since: "2026-03-05T10:04:00Z", days: 5 },
    },
  ];
  const weekly = { waitingAddress: 1, waitingFunds: 1, waitingSetup: 0, waitingApproval: 2, noIdeas: 0, roundsFailed: 0, failedCaptures: 1 };
  const costs: HealthReport["costs"] = {
    since: "2025-12-11T14:00:00.000Z",
    windowDays: 90,
    gifts: 12,
    aiCents: 372,
    lookupCents: 252,
    listLookupCents: 37,
    aiRecords: 41,
    aiEstimated: 2,
    bills: [
      { month: "2026-01-01", vendors: ["Resend", "domain"] },
      { month: "2026-02-01", vendors: ["Resend", "domain"] },
    ],
    billCents: 500,
    billGifts: 6,
    orderFeeCents: 100,
    cardGifts: 2,
    zincFeeCents: 200,
    cardFeeOrders: 2,
    cardFeeCents: 150,
    excludedCents: 42,
  };
  const render = (name: string, report: HealthReport): SampleEmail => {
    const { subject, html, text } = buildHealthEmail(report, link);
    const plain = (s: string) => s.split(`${link}#`).map((part, n) => (n === 0 ? part : part.replace(/^[a-z-]+/, ""))).join(link);
    return { name, email: { subject, html: plain(html ?? ""), text: plain(text) } };
  };
  return [
    render("health-problems", { problems, weekly, isWeekly: true, costs }),
    render("health-weekly-all-clear", { problems: [], weekly, isWeekly: true, costs }),
    render("health-check-failed", checkFailedReport("snapshot")),
  ];
}

/** Each failed gift's fix page and each news row's link, which some emails carry as data, point at `link` too. */
function withLinks(data: unknown, link: string): unknown {
  if (!data || typeof data !== "object") return data;
  let out = data;
  if ("failed" in out && Array.isArray(out.failed)) {
    out = { ...out, failed: out.failed.map((f: object) => ("url" in f ? { ...f, url: link } : f)) };
  }
  // The daily news summary's "It already arrived" links (ALL-33).
  if ("items" in out && Array.isArray(out.items)) {
    out = { ...out, items: out.items.map((i: object) => ("url" in i ? { ...i, url: link } : i)) };
  }
  // The shipped email's tracking pages (ALL-218), per gift (ALL-219).
  if ("gifts" in out && Array.isArray(out.gifts)) {
    const track = (g: object) =>
      "packages" in g && Array.isArray(g.packages) ? { ...g, packages: g.packages.map((p: object) => ("trackUrl" in p ? { ...p, trackUrl: link } : p)) } : g;
    out = { ...out, gifts: out.gifts.map(track) };
  }
  return out;
}
