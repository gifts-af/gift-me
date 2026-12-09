import { describe, expect, it } from "vitest";
import { SAMPLE_DATA, TEMPLATES, renderMorning, type MorningPart, type NotificationKind } from "../notify/templates";
import { emailBody, renderEmail } from "@/lib/email-layout";

const kinds = Object.keys(SAMPLE_DATA) as NotificationKind[];

// store_cancelled_late: nothing more can ship in time, so there is nothing to tap (ALL-33 mock-up).
// gift_on_time and tracking_news: plain links only; nothing needs one main action.
const NO_BUTTON: NotificationKind[] = ["notes_tip", "who_is_this", "notes_not_read", "notes_cant_cancel", "store_cancelled_late", "gift_on_time", "tracking_news", "delivered", "reaction_prompt"];

// Typed loosely: the table is keyed per kind, the loop is generic.
function render(kind: NotificationKind) {
  const s = SAMPLE_DATA[kind];
  const fn = TEMPLATES[kind] as (d: unknown, l: unknown) => ReturnType<(typeof TEMPLATES)["test"]>;
  return fn(s.data, s.links);
}

describe.each(kinds)("template %s", (kind) => {
  const mail = render(kind);
  const urls = Object.values(SAMPLE_DATA[kind].links) as string[];

  it("has a subject", () => expect(mail.subject.length).toBeGreaterThan(0));
  it("has the logo, at most one button, 600px, inline styles only", () => {
    expect(mail.html).toContain("https://giftsaf.com/email-logo.png");
    // One teal button; anything else is a plain link (a hold's "Cancel this gift"). The notes
    // emails (ALL-31) have none: the tip is answered by replying, the choices are equal links.
    expect(emailBody(mail.html).match(/background:#0f766e/g) ?? []).toHaveLength(NO_BUTTON.includes(kind) ? 0 : 1);
    expect(mail.html).toContain("max-width:600px");
    expect(mail.html).not.toContain("<style");
    expect(mail.html).not.toContain("class=");
  });
  it("lays out at the phone's width, not a 980px desktop width (ALL-60)", () => {
    expect(mail.html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">');
    expect(mail.html).toContain('<meta charset="utf-8">');
  });
  it("contains every link in html and text", () => {
    for (const u of urls) {
      expect(mail.html).toContain(u);
      expect(mail.text).toContain(u);
    }
  });
});

describe("escaping", () => {
  it("escapes names in the HTML", () => {
    const s = SAMPLE_DATA.reminder;
    const mail = TEMPLATES.reminder({ ...s.data, personName: '<script>&"' }, s.links);
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain("&lt;script&gt;&amp;&quot;");
  });
});

describe("heads_up", () => {
  it("auto_buy names the gift and date and says how to skip", () => {
    const s = SAMPLE_DATA.heads_up;
    const mail = TEMPLATES.heads_up(
      { ...s.data, mode: "auto_buy", autoBuyIdea: "the stoneware mug set", autoBuyDate: "March 5" },
      { choose: s.links.choose, skip: "https://example.com/a/skip-token" },
    );
    for (const out of [mail.html, mail.text]) {
      expect(out).toContain("the stoneware mug set");
      expect(out).toContain("March 5");
      expect(out).toContain("To skip this gift");
      expect(out).toContain("Review or change");
    }
    expect(mail.html).toContain("https://example.com/a/skip-token");
    expect(emailBody(mail.html).match(/<a[\s>]/g)).toHaveLength(1);
    expect(mail.html).not.toContain("Nothing is bought until you choose.");
  });

  it("heads_up: with no address it says we'll ask at the pick, in the HTML and the text (AC-5)", () => {
    const s = SAMPLE_DATA.heads_up;
    const mail = TEMPLATES.heads_up({ ...s.data, mode: "reminder", askAddress: true }, s.links);
    const line = "We'll ask where to send it when you pick.";
    expect(mail.text).toContain(line);
    // Its own paragraph, straight after the line about arriving in time.
    expect(mail.text.indexOf(line)).toBeGreaterThan(mail.text.indexOf("These gifts can still arrive in time."));
    expect(mail.text).not.toContain(`time. ${line}`);
    expect(mail.html).toContain("ask where to send it when you pick.");
  });

  it("heads_up: with an address there's no such line (AC-5b)", () => {
    const s = SAMPLE_DATA.heads_up;
    const mail = TEMPLATES.heads_up(s.data, s.links);
    expect(mail.text).not.toContain("ask where to send it");
    expect(mail.html).not.toContain("ask where to send it");
  });

  it("reminder mode says nothing is bought until you choose", () => {
    const s = SAMPLE_DATA.heads_up;
    const mail = TEMPLATES.heads_up(s.data, s.links);
    expect(mail.html).toContain("Nothing is bought until you choose.");
    expect(mail.text).toContain("Nothing is bought until you choose.");
  });
});

describe("skipped", () => {
  it("says nothing was bought, what happens next, and has one button; no apology when nobody chose", () => {
    const s = SAMPLE_DATA.skipped;
    const mail = TEMPLATES.skipped(s.data, s.links);
    expect(mail.subject).toBe("No gift for Mom's birthday this time");
    expect(mail.text).toContain(
      "No gift was chosen for Mom's birthday on Saturday, March 14, so we didn't buy anything and you haven't been charged.",
    );
    expect(mail.text).toContain(
      "What happens next: You can still pick something up yourself. We'll be in touch before Mom's next occasion.",
    );
    expect(mail.text).not.toContain("sorry");
    expect(mail.html).toContain("Open Mom&#39;s page");
    expect(emailBody(mail.html).match(/<a[\s>]/g)).toHaveLength(1);
  });
});

// ─── ALL-116: bad news says sorry, what it means, what was charged, and what happens next ───

describe.each([
  "skipped-held",
  "skipped-partial",
  "needs_attention",
  "price_up",
  "out_of_stock",
  "too_late",
  "missed_on_us",
  "failed_late",
  "failed_several",
  "hold_setup",
  "hold_address",
  "hold_trouble",
  "hold_unconfirmed",
  "no_ideas",
] as const)("bad news: %s", (name) => {
  const mail = (() => {
    const s = SAMPLE_DATA.skipped;
    if (name === "skipped-held") return TEMPLATES.skipped({ ...s.data, held: true }, s.links);
    if (name === "skipped-partial") {
      return TEMPLATES.skipped({ ...s.data, held: true, partial: { cancelled: ["Linen apron"], onItsWay: ["Mug"], coming: true } }, s.links);
    }
    return render(name);
  })();
  it("apologizes, says what was charged, and says what happens next", () => {
    expect(mail.text).toMatch(/sorry/i);
    expect(mail.text).toMatch(/haven't been charged|won't be charged/);
    expect(mail.text).toContain("What happens next:");
  });
});

describe("final_notice", () => {
  it("names the order-by time instead of claiming it's the last day", () => {
    const s = SAMPLE_DATA.final_notice;
    const mail = TEMPLATES.final_notice({ ...s.data, orderByText: "Thursday, March 12" }, s.links);
    expect(mail.text).not.toContain("last day");
    expect(mail.text).toContain("Choose a gift by Thursday, March 12 so it arrives in time.");
  });
});

describe("heads_up late", () => {
  it("adds the time-is-short line only when late", () => {
    const s = SAMPLE_DATA.heads_up;
    const line = "Mom's birthday is close, so we've kept only gifts that can still arrive in time.";
    expect(TEMPLATES.heads_up({ ...s.data, late: true }, s.links).text).toContain(line);
    expect(TEMPLATES.heads_up(s.data, s.links).text).not.toContain(line);
    const auto = { ...s.data, mode: "auto_buy" as const, autoBuyIdea: "x", autoBuyDate: "y", late: true };
    expect(TEMPLATES.heads_up(auto, s.links).text).toContain(line);
  });
});

describe("guided questions link (ALL-26 AC-10)", () => {
  const QUESTIONS_URL = "https://example.com/a/questions-token";

  it.each(["heads_up", "reminder"] as const)("%s shows it under the one button, in html and text", (kind) => {
    const s = SAMPLE_DATA[kind];
    const render = TEMPLATES[kind] as (d: unknown, l: unknown) => { html: string; text: string };
    const mail = render({ ...s.data, questions: 3 }, { ...s.links, questions: QUESTIONS_URL });
    expect(mail.html).toContain(QUESTIONS_URL);
    expect(mail.text).toContain(`Answer 3 quick questions about Mom: ${QUESTIONS_URL}`);
    // The button, the questions link, and a Buy this link per idea (ALL-29).
    expect(emailBody(mail.html).match(/<a[\s>]/g)).toHaveLength(2 + 3);
    expect(emailBody(mail.html).match(/background:#0f766e/g)).toHaveLength(1);
    expect(mail.html.indexOf(s.links.choose)).toBeLessThan(mail.html.indexOf(QUESTIONS_URL));
  });

  it("says question, not questions, for one", () => {
    const s = SAMPLE_DATA.reminder;
    const mail = TEMPLATES.reminder({ ...s.data, questions: 1 }, { ...s.links, questions: QUESTIONS_URL });
    expect(mail.text).toContain("Answer 1 quick question about Mom");
  });

  it("the auto-buy heads-up shows it too", () => {
    const s = SAMPLE_DATA.heads_up;
    const data = { ...s.data, mode: "auto_buy" as const, autoBuyIdea: "A mug", autoBuyDate: "Mar 1", questions: 2 };
    expect(TEMPLATES.heads_up(data, { ...s.links, questions: QUESTIONS_URL }).html).toContain(QUESTIONS_URL);
  });

  it("is absent without one", () => {
    const s = SAMPLE_DATA.reminder;
    expect(TEMPLATES.reminder(s.data, s.links).text).not.toContain("quick question");
  });
});

// ─── ALL-32: holds and failures (approved mock-ups, design/mockups/ALL-32-emails*.html) ───

const HOLDS = ["hold_setup", "hold_address", "hold_trouble"] as const;

describe.each(HOLDS)("hold email %s", (kind) => {
  const mail = render(kind);
  it("says the cost plainly, with no Alpha label (ALL-114), and a plain cancel link under the button", () => {
    const cancel = (SAMPLE_DATA[kind].links as { cancel: string }).cancel;
    // Every buyer pays by card (planning 72), so the fee is always the GiftsAF fee, never Zinc's.
    expect(mail.text).toContain("Once it's sorted, we'll buy the gift: its price plus the GiftsAF fee.");
    expect(mail.text).not.toMatch(/zinc|balance|wallet/i);
    expect(mail.text).toContain(`Changed your mind? Cancel this gift: ${cancel}`);
    expect(emailBody(mail.html).match(/<a[\s>]/g)).toHaveLength(2);
  });
});

it("no email says Alpha (ALL-114)", () => {
  for (const kind of kinds) expect(render(kind).text).not.toContain("Alpha");
});

describe("failed_late (a failure after the round closed, or untold when it closed)", () => {
  it("one gift: sorry, why, nothing charged, and too late to choose again", () => {
    const mail = render("failed_late");
    expect(mail.subject).toBe("We're sorry, we couldn't buy Mom's gift");
    expect(mail.text).toContain(
      "We know you were counting on the Le Creuset mug set for Mom's birthday on Saturday, March 14, and we're sorry it didn't work out. It isn't available to buy any more. You haven't been charged for it.",
    );
    expect(mail.text).toContain(
      "What happens next: it's too late for us to send another gift in time, but you can still pick something up yourself. This round is now closed.",
    );
    expect(mail.text).toContain("Open Mom's page:");
  });

  it("says the store couldn't place it when the reason isn't known", () => {
    const s = SAMPLE_DATA.failed_late;
    const mail = TEMPLATES.failed_late({ ...s.data, failed: [{ title: "Mug" }] }, s.links);
    expect(mail.text).toContain("The store couldn't place the order. You haven't been charged for it.");
  });

  it("names a gift of the round that is on its way", () => {
    const s = SAMPLE_DATA.failed_late;
    const mail = TEMPLATES.failed_late({ ...s.data, onItsWay: ["Linen apron"] }, s.links);
    expect(mail.text).toContain("The Linen apron is ordered and on its way.");
  });

  it("several gifts: one email, a row with the reason for each (AC-15)", () => {
    const s = SAMPLE_DATA.failed_late;
    const failed = [
      { title: "Mug", detail: "The price went up more than you allowed for." },
      { title: "Apron", detail: "It isn't available to buy any more." },
    ];
    const mail = TEMPLATES.failed_late({ ...s.data, failed }, s.links);
    expect(mail.subject).toBe("We're sorry, we couldn't buy 2 of Mom's birthday gifts");
    expect(mail.text).toContain("- Mug (The price went up more than you allowed for.)");
    expect(mail.text).toContain("- Apron (It isn't available to buy any more.)");
    expect(mail.text).toContain("You haven't been charged for them.");
  });
});

describe("failed_several (ALL-116: two or more failed while the round is open)", () => {
  const s = SAMPLE_DATA.failed_several;
  it("says how many were tried and failed, names what's on its way, and a row and link per gift", () => {
    const mail = TEMPLATES.failed_several(s.data, s.links);
    expect(mail.subject).toBe("Sorry, 2 of Mom's birthday gifts couldn't be bought");
    expect(mail.text).toContain(
      "We're sorry. We tried to order 3 gifts for Mom's birthday on Saturday, March 14, and 2 of them didn't go through. You haven't been charged for either.",
    );
    expect(mail.text).toContain("The good news: the Cast-iron herb planter is ordered and on its way.");
    expect(mail.text).toContain("- Le Creuset mug set (The price went up more than you allowed for. Approve the new price, or choose another gift.)");
    expect(mail.text).toContain(`Review the new price for the Le Creuset mug set: ${s.data.failed[0].url}`);
    expect(mail.text).toContain(`Choose another gift instead of the Linen apron: ${s.data.failed[1].url}`);
    expect(mail.text).toContain("Choose by Thursday, March 5 so it arrives in time.");
    expect(emailBody(mail.html).match(/background:#0f766e/g)).toHaveLength(1);
  });

  it("says neither when both of two failed, and leaves out the good news when nothing is on its way", () => {
    const mail = TEMPLATES.failed_several({ ...s.data, tried: 2, onItsWay: undefined }, s.links);
    expect(mail.text).toContain("and neither of them went through. You haven't been charged for either.");
    expect(mail.text).not.toContain("good news");
  });

  it("says none, and them, when three of three failed", () => {
    const three = [...s.data.failed, { title: "Vase", detail: "It isn't available to buy any more. Choose another gift.", url: "https://example.com/rounds/r1/fix/o3" }];
    const mail = TEMPLATES.failed_several({ ...s.data, tried: 3, failed: three, onItsWay: undefined }, s.links);
    expect(mail.text).toContain("and none of them went through. You haven't been charged for them.");
  });
});

describe("a failure email names the round's other gifts that were ordered", () => {
  type Others = { onItsWay?: string[]; ordering?: string[]; arrived?: string[]; working?: string[] };
  const textFor = (kind: "price_up" | "out_of_stock" | "too_late", d: Others) => TEMPLATES[kind]({ ...SAMPLE_DATA[kind].data, ...d }, SAMPLE_DATA[kind].links).text;

  it.each(["price_up", "out_of_stock", "too_late"] as const)("%s: a placed gift, one still being ordered, both, and none", (kind) => {
    expect(textFor(kind, { onItsWay: ["Linen apron"] })).toContain("The good news: the Linen apron is ordered and on its way.");
    expect(textFor(kind, { ordering: ["Linen apron"] })).toContain(
      "The good news: we're ordering the Linen apron, and we'll email you as soon as the store confirms it.",
    );
    const both = textFor(kind, { onItsWay: ["Linen apron"], ordering: ["Tote", "Vase"] });
    expect(both).toContain("The good news: the Linen apron is ordered and on its way.");
    expect(both).toContain("We're ordering the Tote and the Vase, and we'll email you as soon as the store confirms them.");
    expect(textFor(kind, {})).not.toContain("good news");
  });

  it.each(["price_up", "out_of_stock", "too_late"] as const)("%s: what else is bought depends on the other gifts", (kind) => {
    const alone = textFor(kind, {});
    expect(alone).toContain("Nothing is bought until you choose.");
    expect(alone).toContain("you haven't been charged for it.");
    for (const d of [{ onItsWay: ["Tote"] }, { ordering: ["Tote"] }, { arrived: ["Tote"] }]) {
      expect(textFor(kind, d)).toContain("Nothing else is bought until you choose.");
    }
    // One that may be bought any moment: nothing is promised about buying.
    const working = textFor(kind, { working: ["Tote", "Vase"] });
    expect(working).toContain("We're still working on the Tote and the Vase.");
    expect(working).not.toMatch(/is bought until/);
    expect(textFor(kind, { arrived: ["Tote"] })).toContain("The good news: the Tote has arrived.");
    expect(textFor(kind, { arrived: ["Tote", "Vase"], onItsWay: ["Mug"] })).toContain("The Tote and the Vase have arrived.");
  });

  it("needs_attention and failed_several say what we're still working on instead of that nothing is bought", () => {
    const a = SAMPLE_DATA.needs_attention;
    const one = TEMPLATES.needs_attention({ ...a.data, working: ["Tote"] }, a.links).text;
    expect(one).toContain("What happens next: we're still working on the Tote. Choose another gift by");
    expect(one).not.toMatch(/is bought until/);
    const s = SAMPLE_DATA.failed_several;
    const several = TEMPLATES.failed_several({ ...s.data, working: ["Tote"] }, s.links).text;
    expect(several).toContain("We're still working on the Tote.");
    expect(several).not.toMatch(/is bought until/);
  });

  it("needs_attention and failed_several too", () => {
    const a = SAMPLE_DATA.needs_attention;
    expect(TEMPLATES.needs_attention({ ...a.data, ordering: ["Tote"] }, a.links).text).toContain("The good news: we're ordering the Tote");
    const s = SAMPLE_DATA.failed_several;
    expect(TEMPLATES.failed_several({ ...s.data, onItsWay: undefined, ordering: ["Tote"] }, s.links).text).toContain("The good news: we're ordering the Tote");
  });
});

describe.each(["hold_unconfirmed", "price_up", "out_of_stock", "too_late", "missed_on_us", "ordered", "failed_late", "failed_several"] as const)("%s", (kind) => {
  it("has no cancel link", () => {
    expect(render(kind).text).not.toContain("Cancel this gift");
  });
});

describe("the other gift emails match the approved wording (ALL-116)", () => {
  it("hold_setup", () => {
    // A setup hold only ever means the phone is missing: the card is saved.
    const mail = render("hold_setup");
    expect(mail.subject).toBe("Add your phone number to buy Mom's gift");
    expect(mail.text).toMatch(/sorry/i);
    expect(mail.text).toContain("but we don't have your phone number, so we couldn't buy it. You haven't been charged.");
    expect(mail.text).toContain("What happens next: stores need a phone number for delivery. Add yours and we'll buy it on our next daily run.");
    expect(mail.text).toContain("Add your phone number:");
  });

  it("hold_address", () => {
    const mail = render("hold_address");
    expect(mail.subject).toBe("Sorry, Mom's gift needs an address");
    expect(mail.text).toContain(
      "You chose the Le Creuset mug set for Mom's birthday on Saturday, March 14, but we don't have an address we can ship to, so we haven't bought it yet.",
    );
    expect(mail.text).toContain("Fix the address:");
  });

  it("price_up", () => {
    const mail = render("price_up");
    expect(mail.subject).toBe("Sorry, the price of Mom's gift went up");
    expect(mail.text).toContain(
      "We're sorry. The price of the Le Creuset mug set for Mom's birthday on Saturday, March 14 went up more than you allowed for, so we didn't buy it and you haven't been charged for it.",
    );
    expect(mail.text).toContain("Review the gift:");
    expect(mail.text).toContain("Nothing is bought until you choose. Choose by Thursday, March 5 so it arrives in time.");
  });

  it("out_of_stock", () => {
    const mail = render("out_of_stock");
    expect(mail.text).toContain("The Le Creuset mug set for Mom's birthday on Saturday, March 14 isn't available to buy any more, so we didn't buy it");
    expect(mail.text).toContain("choose another gift by Thursday, March 5 and we'll send it in time.");
    expect(mail.text).toContain("Choose another gift:");
  });

  it("too_late", () => {
    const mail = render("too_late");
    expect(mail.subject).toBe("Sorry, Mom's gift can't arrive in time");
    expect(mail.text).toContain("you can still choose something that ships faster, by Thursday, March 5.");
    expect(mail.text).toContain("See faster gifts:");
  });

  it("needs_attention: the one button opens the gift's fix page and says so", () => {
    const s = SAMPLE_DATA.needs_attention;
    const mail = TEMPLATES.needs_attention(s.data, { open: "https://example.com/rounds/r1/fix/o1" });
    expect(mail.text).toContain("Review the gift: https://example.com/rounds/r1/fix/o1");
    expect(mail.html).toMatch(/background:#0f766e[^>]*>Review the gift</);
    expect(mail.text).not.toContain("Open Mom's page");
  });

  it("needs_attention: says when to choose again, or what happens next once there's nothing to choose", () => {
    const s = SAMPLE_DATA.needs_attention;
    expect(TEMPLATES.needs_attention(s.data, s.links).text).toContain("Choose another gift by Thursday, March 5 so it arrives in time.");
    expect(TEMPLATES.needs_attention({ ...s.data, orderByText: undefined }, s.links).text).toContain(
      "What happens next: You can still pick something up yourself.",
    );
  });

  it("hold_unconfirmed", () => {
    const mail = render("hold_unconfirmed");
    expect(mail.subject).toBe("We're confirming Mom's gift with the store");
    expect(mail.text).toContain("we'll email you as soon as we know. You won't be charged twice.");
    expect(mail.text).toContain("Open Mom's page:");
  });

  it("hold_trouble", () => {
    const mail = render("hold_trouble");
    expect(mail.subject).toBe("Sorry, we're having trouble ordering Mom's gift");
    expect(mail.text).toContain("Sorry, we're still trying to order Mom's gift");
  });

  it("missed_on_us: on us, sorry, nothing bought or charged (owner)", () => {
    const mail = render("missed_on_us");
    expect(mail.subject).toBe("We're sorry, we couldn't send Mom's gift in time");
    expect(mail.text).toContain(
      "A problem on our side stopped us placing the order before it was too late to arrive.\n\nThat's on us, and we're sorry. Nothing was bought and you haven't been charged.",
    );
    expect(mail.text).toContain("What happens next: we're looking into what went wrong.");
    expect(mail.text).toContain("Open Mom's page:");
  });

  it("skipped says a chosen gift wasn't bought, when one was held", () => {
    const s = SAMPLE_DATA.skipped;
    const mail = TEMPLATES.skipped({ ...s.data, held: true }, s.links);
    expect(mail.text).not.toContain("No gift was chosen");
    expect(mail.subject).toBe("Sorry, we couldn't buy Mom's gift in time");
    expect(mail.text).toContain(
      "We're sorry. The gift you chose for Mom's birthday on Saturday, March 14 couldn't be bought in time, so we didn't buy it and you haven't been charged.",
    );
  });
});

describe("heads_up's subject says where the gifts came from", () => {
  const idea = { title: "Fly rod", price: "$40" };
  const subject = (n: number, allFromList?: boolean) =>
    TEMPLATES.heads_up(
      { personName: "Jenn", occasion: "Christmas", dateText: "Fri, Dec 25", mode: "reminder", ideas: Array.from({ length: n }, () => idea), ...(allFromList ? { allFromList } : {}) },
      { choose: "https://x.test/r", ...Object.fromEntries(Array.from({ length: n }, (_, i) => [`buy${i}`, "https://x.test/b"])) },
    ).subject;

  it.each([
    [3, true, "Jenn's Christmas: 3 gifts from their list"],
    [1, true, "Jenn's Christmas: 1 gift from their list"],
    [3, undefined, "Jenn's Christmas: 3 gift ideas"],
    [1, undefined, "Jenn's Christmas: 1 gift idea"],
  ])("%i, all from the list: %s", (n, list, want) => expect(subject(n, list)).toBe(want));
});

// ALL-167: these open the gift's own page; the skipped emails with nothing on the way stay on the person's.
describe("the button to the gift", () => {
  const link = { open: "https://example.com/rounds/r1" };
  it.each([
    ["ordered", TEMPLATES.ordered(SAMPLE_DATA.ordered.data, link)],
    ["several failures", TEMPLATES.failed_several(SAMPLE_DATA.failed_several.data, link)],
    ["a cancelled gift next to one on its way", TEMPLATES.skipped({ ...SAMPLE_DATA.skipped.data, held: true, partial: { cancelled: ["Apron"], onItsWay: ["Mug"], coming: true } }, link)],
  ])("%s: See Mom's gift", (_what, mail) => {
    expect(mail.text).toContain("See Mom's gift: https://example.com/rounds/r1");
    expect(mail.text).not.toContain("Open Mom's page");
  });

  it("with nothing coming, a cancelled gift's email opens their page", () => {
    const mail = TEMPLATES.skipped({ ...SAMPLE_DATA.skipped.data, held: true, partial: { cancelled: ["Apron"], onItsWay: [], coming: false } }, link);
    expect(mail.text).toContain("Open Mom's page");
    expect(mail.text).not.toContain("See Mom's gift");
  });

  it.each([false, true])("skipped (held: %s) opens their page", (held) => {
    expect(TEMPLATES.skipped({ ...SAMPLE_DATA.skipped.data, held }, link).text).toContain("Open Mom's page");
  });
});

describe("ordered (PRD A-8, owner)", () => {
  it("says it's ordered and where it's going, city only, with one button", () => {
    const mail = render("ordered");
    expect(mail.subject).toBe("Mom's gift is ordered");
    expect(mail.text).toContain(
      "We ordered the Le Creuset mug set for Mom's birthday on Saturday, March 14. It's on its way to Dayton.",
    );
    // There is no shipped email, so none is promised.
    expect(mail.text).not.toContain("ships");
    expect(mail.text).toContain("See Mom's gift:");
    expect(emailBody(mail.html).match(/<a[\s>]/g)).toHaveLength(1);
  });

  it("says the fee is at cost under a card order's button, and nothing for a wallet buyer", () => {
    const s = SAMPLE_DATA.ordered;
    const wallet = TEMPLATES.ordered(s.data, s.links);
    // The snapshot was taken from main's rendering, so a wallet buyer's email stays byte for byte the same.
    expect({ subject: wallet.subject, text: wallet.text, html: wallet.html }).toMatchSnapshot();
    expect(wallet.text).not.toContain("At cost");
    const card = TEMPLATES.ordered({ ...s.data, gifts: [{ ...s.data.gifts[0], charge: { goodsText: "$25.00", feeText: "$2.00", totalText: "$27.00" } }] }, s.links);
    expect(card.text).toContain(
      "At cost, shared by everyone. Every penny of this fee pays for what your gift costs to run: the ordering service, the AI ideas and store lookups, the app's infrastructure, and the card company. We add nothing on top.",
    );
    expect(card.text.indexOf("See Mom's gift:")).toBeLessThan(card.text.indexOf("At cost, shared"));
  });

  it("leaves the place out when the city isn't known", () => {
    const s = SAMPLE_DATA.ordered;
    expect(TEMPLATES.ordered({ ...s.data, gifts: [{ giftTitle: "Le Creuset mug set" }] }, s.links).text).toContain("It's on its way.");
  });

  it("several gifts of a round ordered together: one email listing each, with its charge", () => {
    const s = SAMPLE_DATA.ordered;
    const charge = (goods: string, fee: string, total: string) => ({ goodsText: goods, feeText: fee, totalText: total });
    const mail = TEMPLATES.ordered(
      {
        ...s.data,
        gifts: [
          { giftTitle: "Le Creuset mug set", cityText: "Dayton", charge: charge("$22.59", "$3.05", "$25.64") },
          { giftTitle: "Linen apron", cityText: "Dayton", charge: charge("$18.00", "$2.90", "$20.90") },
        ],
      },
      s.links,
    );
    expect(mail.subject).toBe("Mom's gifts are ordered");
    expect(mail.text).toContain("We ordered two gifts for Mom's birthday on Saturday, March 14. They're on their way to Dayton.");
    expect(mail.text).toContain("Le Creuset mug set");
    expect(mail.text).toContain("$22.59 price, shipping and tax · GiftsAF fee $3.05 · Charged to your card: $25.64");
    expect(mail.text).toContain("$18.00 price, shipping and tax · GiftsAF fee $2.90 · Charged to your card: $20.90");
    expect(mail.text).toContain(`See Mom's gifts: ${s.links.open}`);
    expect(mail.text).toContain("At cost, shared by everyone.");
    expect(emailBody(mail.html).match(/background:#0f766e/g) ?? []).toHaveLength(1);
  });

  it("several gifts to different places name each place; without charges, no fee tip", () => {
    const s = SAMPLE_DATA.ordered;
    const mail = TEMPLATES.ordered({ ...s.data, gifts: [{ giftTitle: "Mug", cityText: "Dayton" }, { giftTitle: "Apron", cityText: "Austin" }, { giftTitle: "Vase" }] }, s.links);
    expect(mail.text).toContain("We ordered three gifts for Mom's birthday on Saturday, March 14. They're on their way.");
    expect(mail.text).toContain("On its way to Dayton");
    expect(mail.text).toContain("On its way to Austin");
    expect(mail.text).not.toContain("At cost");
  });
});

describe("skipped, partly (a held gift cancelled at the deadline next to one on its way)", () => {
  it("says which was cancelled, that nothing was charged for it, and which is on its way", () => {
    const s = SAMPLE_DATA.skipped;
    const mail = TEMPLATES.skipped({ ...s.data, held: true, partial: { cancelled: ["Linen apron"], onItsWay: ["Le Creuset mug set"], coming: true } }, s.links);
    expect(mail.text).toContain(
      "We're sorry. We couldn't buy the Linen apron for Mom's birthday in time, so we cancelled it. You haven't been charged for it.",
    );
    expect(mail.text).toContain("The good news: the Le Creuset mug set is ordered and on its way.");
    expect(mail.text).toContain("What happens next: you can still pick something up yourself in its place.");
    expect(mail.text).not.toContain("No gift");
  });

  it("says nothing about a gift that isn't confirmed yet", () => {
    const s = SAMPLE_DATA.skipped;
    const mail = TEMPLATES.skipped({ ...s.data, held: true, partial: { cancelled: ["Linen apron"], onItsWay: [], coming: true } }, s.links);
    expect(mail.text).toContain("Sorry, we had to cancel one of Mom's gifts");
    expect(mail.text).toContain("so we cancelled it. You haven't been charged for it.");
    expect(mail.text).not.toContain("on its way");
  });
});

// ALL-31: emailed notes. Copy from design/plans/ALL-31-email-capture.md > How it works.
describe("notes emails (ALL-31)", () => {
  const both = (m: { html: string; text: string }) => [m.html, m.text];

  it("notes_tip names the person and says to reply (AC-15)", () => {
    const mail = TEMPLATES.notes_tip({ personName: "Dad" }, {});
    expect(mail.subject).toContain("Dad");
    for (const out of both(mail)) {
      expect(out).toContain("Did you know?");
      expect(out).toMatch(/Reply to this with anything you learn about Dad, like (&quot;|")wants a new fly rod(&quot;|"), and we(&#39;|')ll remember it\./);
    }
  });

  it("who_is_this has one link per choice, in order, plus Someone else (AC-3)", () => {
    const links = { choice0: "https://x.test/a/t0", choice1: "https://x.test/a/t1", someoneElse: "https://x.test/give" };
    const mail = TEMPLATES.who_is_this({ subject: "Fly rod", choices: [{ name: "Dad" }, { name: "Uncle Bob" }] }, links);
    expect(mail.subject).toBe("Who is your note about?");
    expect(mail.text).toContain("Dad: https://x.test/a/t0");
    expect(mail.text).toContain("Uncle Bob: https://x.test/a/t1");
    expect(mail.text).toContain("Someone else: https://x.test/give");
    expect(mail.text.indexOf("Dad:")).toBeLessThan(mail.text.indexOf("Uncle Bob:"));
    for (const out of both(mail)) expect(out).toMatch(/Fly rod/);
    expect(mail.html).toContain('href="https://x.test/give"');
  });

  it("who_is_this refuses a choice with no link, rather than sending href=undefined", () => {
    const render = () =>
      TEMPLATES.who_is_this({ subject: "x", choices: [{ name: "Dad" }, { name: "Mom" }] }, { choice0: "u0", someoneElse: "up" });
    expect(render).toThrow("no link for choice 1");
  });

  it("who_is_this says each name works once", () => {
    const s = SAMPLE_DATA.who_is_this;
    expect(TEMPLATES.who_is_this(s.data, s.links).text).toContain("Each name works once.");
  });

  it("who_is_this reads well with no subject", () => {
    const mail = TEMPLATES.who_is_this({ subject: "", choices: [{ name: "Dad" }] }, { choice0: "u0", someoneElse: "up" });
    expect(mail.text).not.toContain('""');
    expect(mail.text).toContain("couldn't tell who it's about");
  });

  it("notes_not_read says emailed notes aren't open on the account yet (AC-10)", () => {
    const mail = TEMPLATES.notes_not_read({}, {});
    for (const out of both(mail)) {
      expect(out).toMatch(/Emailed notes aren(&#39;|')t open on your account yet/);
      expect(out).not.toMatch(/alpha/i);
      expect(out).toMatch(/didn(&#39;|')t keep or read/);
    }
  });

  it("notes_cant_cancel says replies can't cancel a gift and points to the email's button (AC-14)", () => {
    const mail = TEMPLATES.notes_cant_cancel({}, {});
    for (const out of both(mail)) {
      expect(out).toMatch(/We saved your note/);
      expect(out).toMatch(/can(&#39;|')t cancel a gift/);
      expect(out).toContain("use the button in the email about it");
    }
  });
});

// ─── ALL-27: a round that couldn't get gift ideas, and ideas over the budget ───

describe("no_ideas (ALL-27 AC-9)", () => {
  const links = { questions: "https://x.test/a/questions" };

  it("no_ideas says sorry, nothing was charged, and links the questions", () => {
    const mail = TEMPLATES.no_ideas({ personName: "Mom", again: false }, links);
    expect(mail.subject).toBe("Sorry, we couldn't get gift ideas for Mom yet");
    expect(mail.text).toMatch(/sorry/i);
    // True whether nothing fit, a service was down, or we know too little about them.
    expect(mail.text).toContain("We don't have gift ideas for Mom yet.");
    expect(mail.text).not.toContain("couldn't find");
    expect(mail.text).toContain("haven't been charged");
    expect(mail.text).toContain("What happens next: telling us more about Mom helps. We'll try once more after you add something.");
    expect(mail.text).toContain("Tell us more about Mom");
    expect(mail.text).toContain("before the date passes");
    expect(mail.html).toContain('href="https://x.test/a/questions"');
    expect(emailBody(mail.html).match(/background:#0f766e/g)).toHaveLength(1);
  });

  it("the again version says it tried with the new facts", () => {
    const mail = TEMPLATES.no_ideas({ personName: "Mom", again: true }, links);
    expect(mail.subject).toBe("Sorry, we couldn't get gift ideas for Mom yet");
    expect(mail.text).toContain("We tried again and still couldn't find a good fit for Mom.");
    expect(mail.text).toContain("haven't been charged");
    // It promises neither a retry nor a skip: a newer fact may still earn a run.
    expect(mail.text).toContain("Unless you tell us something new and we find a gift, we'll skip this occasion.");
    expect(mail.text).not.toMatch(/try (one last time|once more|again after)/);
    expect(mail.text).toContain("Tell us more about Mom");
    expect(mail.html).toContain('href="https://x.test/a/questions"');
    expect(mail.text).not.toContain("try once more");
  });
});

describe("no_ideas with every run spent", () => {
  it.each([false, true])("promises no run and no change of mind (again: %s)", (again) => {
    const mail = TEMPLATES.no_ideas({ personName: "Mom", again, spent: true }, { questions: "https://x.test/a/q" });
    expect(mail.text).toContain("What happens next: we'll skip this occasion. Telling us more about Mom helps us next time.");
    expect(mail.text).not.toMatch(/try once more|unless you/i);
  });
});

describe("AC-10: no_ideas when it's too late", () => {
  const mail = TEMPLATES.no_ideas({ personName: "Mom", again: false, tooLate: true }, {});

  it("says no gift can arrive in time, suggests something local, and asks for nothing", () => {
    expect(mail.subject).toBe("Sorry, no gift can arrive in time for Mom");
    expect(mail.text).toContain("We don't have a gift idea for Mom, and nothing ordered now can arrive in time. You haven't been charged.");
    expect(mail.text).toContain("flowers or a gift from a local shop");
    expect(mail.text).not.toMatch(/tell(ing)? us more|question|fact/i);
    expect(mail.html).not.toContain("background:#0f766e");
  });

  it("the again version is the same", () => {
    expect(TEMPLATES.no_ideas({ personName: "Mom", again: true, tooLate: true }, {})).toEqual(mail);
  });
});

describe("heads_up for ideas that came back", () => {
  const s = SAMPLE_DATA.heads_up;
  const back = (restored: "none" | "failed") => TEMPLATES.heads_up({ ...s.data, mode: "reminder", allFromList: true, restored }, s.links);

  it.each([
    ["none", "We didn't find anything new. These are still here if you want one."],
    ["failed", "We couldn't finish looking. These are still here if you want one."],
  ] as const)("AC-1, AC-2: after %s the subject and the first line say so", (restored, line) => {
    const mail = back(restored);
    expect(mail.subject).toBe("Mom's birthday: your earlier ideas are still here");
    expect(mail.text).toContain(line);
    expect(mail.text.indexOf(line)).toBeLessThan(mail.text.indexOf("Mom's birthday is Saturday, March 14."));
    expect(emailBody(mail.html).match(/Buy this/g)).toHaveLength(3);
  });

  it("a plain heads-up says neither", () => {
    const mail = TEMPLATES.heads_up(s.data, s.links);
    expect(mail.text).not.toContain("still here if you want one");
  });
});

describe("over-budget ideas (ALL-27)", () => {
  const ideas = [
    { title: "Stoneware mug set", price: "$42" },
    { title: "Espresso machine", price: "$95", overBudget: true },
  ];

  it("an over-budget idea is labeled in the heads-up", () => {
    const s = SAMPLE_DATA.heads_up;
    const mail = TEMPLATES.heads_up({ ...s.data, mode: "reminder", ideas }, s.links);
    expect(mail.text).toContain("- Espresso machine · $95 (Over budget)");
    expect(mail.text).toContain("- Stoneware mug set · $42\n");
    expect(mail.html).toContain("Over budget");
  });

  it("and in the reminders", () => {
    const s = SAMPLE_DATA.reminder;
    expect(TEMPLATES.reminder({ ...s.data, ideas }, s.links).text).toContain("Espresso machine · $95 (Over budget)");
    const f = SAMPLE_DATA.final_notice;
    expect(TEMPLATES.final_notice({ ...f.data, ideas }, f.links).text).toContain("Espresso machine · $95 (Over budget)");
  });
});

// ─── ALL-29: Buy this links ───

describe("the approval emails link each idea (ALL-29 AC-1)", () => {
  const BUY = (i: number) => `https://example.com/rounds/r1/buy?ideas=i${i}`;
  const links = { choose: "https://example.com/rounds/r1", buy0: BUY(0), buy1: BUY(1), buy2: BUY(2) };

  it("the heads-up has a Buy this link per idea and one button to the round screen", () => {
    const s = SAMPLE_DATA.heads_up;
    const mail = TEMPLATES.heads_up(s.data, links);
    expect(emailBody(mail.html).match(/Buy this/g)).toHaveLength(3);
    for (let i = 0; i < 3; i++) {
      expect(mail.html).toContain(`href="${BUY(i)}"`);
      expect(mail.text).toContain(`Buy this ›: ${BUY(i)}`);
    }
    expect(emailBody(mail.html).match(/background:#0f766e/g)).toHaveLength(1);
    expect(mail.html).toMatch(/background:#0f766e[^>]*>Pick several or none of these</);
    expect(mail.html).toContain('href="https://example.com/rounds/r1"');
    expect(mail.text).toContain("Pick several or none of these: https://example.com/rounds/r1");
  });

  it("each row shows when it arrives, the store and the reason", () => {
    const s = SAMPLE_DATA.heads_up;
    const mail = TEMPLATES.heads_up(s.data, links);
    expect(mail.text).toContain("- Stoneware mug set · $42 (Arrives by Mar 5 · Amazon)");
    expect(mail.text).toContain("Loves tea.");
    expect(mail.html).toContain("font-style:italic");
  });

  it("an over-budget idea says so beside its arrival", () => {
    const s = SAMPLE_DATA.heads_up;
    const ideas = [{ ...s.data.ideas[0], overBudget: true }, ...s.data.ideas.slice(1)];
    const mail = TEMPLATES.heads_up({ ...s.data, ideas }, links);
    expect(mail.text).toContain("(Over budget · Arrives by Mar 5 · Amazon)");
  });

  it("a missing buy link is refused rather than sent as href=undefined", () => {
    const s = SAMPLE_DATA.heads_up;
    expect(() => TEMPLATES.heads_up(s.data, { choose: links.choose, buy0: BUY(0) })).toThrow(/buy1/);
  });

  it("reminder and final notice carry the same links", () => {
    const r = SAMPLE_DATA.reminder;
    const f = SAMPLE_DATA.final_notice;
    for (const mail of [TEMPLATES.reminder(r.data, links), TEMPLATES.final_notice(f.data, links)]) {
      expect(emailBody(mail.html).match(/Buy this/g)).toHaveLength(3);
      expect(mail.html).toContain(`href="${BUY(2)}"`);
      expect(mail.html).toMatch(/background:#0f766e[^>]*>Pick several or none of these</);
      expect(mail.html).toContain('href="https://example.com/rounds/r1"');
      expect(emailBody(mail.html).match(/background:#0f766e/g)).toHaveLength(1);
    }
  });

  it("the auto-buy heads-up keeps its button and has no Buy this links", () => {
    const s = SAMPLE_DATA.heads_up;
    const mail = TEMPLATES.heads_up({ ...s.data, mode: "auto_buy", autoBuyIdea: "the mug", autoBuyDate: "March 5" }, links);
    expect(mail.html).not.toContain("Buy this");
    expect(mail.html).toContain("Review or change");
  });
});

describe("failure emails link each gift to its own fix page (ALL-29 AC-16)", () => {
  it("failed_several links each gift to its own fix page", () => {
    const s = SAMPLE_DATA.failed_several;
    const [a, b] = s.data.failed;
    const mail = TEMPLATES.failed_several(s.data, s.links);
    expect(mail.text).toContain(`${a.action}: ${a.url}`);
    expect(mail.text).toContain(`${b.action}: ${b.url}`);
    expect(a.url).not.toBe(b.url);
    expect(mail.html).toContain(`href="${a.url}"`);
    expect(mail.html).toContain(`href="${b.url}"`);
    expect(emailBody(mail.html).match(/background:#0f766e/g)).toHaveLength(1);
  });

  it("a single price_up email opens that order's fix page", () => {
    const s = SAMPLE_DATA.price_up;
    const url = "https://example.com/rounds/r1/fix/o1";
    const mail = TEMPLATES.price_up(s.data, { open: url });
    expect(mail.html).toContain(`href="${url}"`);
    expect(mail.text).toContain(`Review the gift: ${url}`);
  });
});

describe("store_cancelled_late (the store cancelled, too late to ship another)", () => {
  const s = () => SAMPLE_DATA.store_cancelled_late;

  it("one gift: sorry, the store and the refund, too late, what you can do, what happens next", () => {
    const mail = TEMPLATES.store_cancelled_late(s().data, s().links);
    expect(mail.subject).toBe("Sorry, the store cancelled Mom's gift");
    expect(mail.text).toContain("We're sorry. Walmart cancelled the Le Creuset mug set for Mom's birthday on Saturday, March 14.");
    // Paid by card (planning 72): the whole charge goes back to the card.
    expect(mail.text).toContain("The whole charge, $42.18, is refunded to your card, fee included. It can take 5 to 10 days to show.");
    expect(mail.text).toContain("It's too late for us to ship another gift in time.");
    expect(mail.text).toContain("Get something locally for the day");
    expect(mail.text).toContain("Or send something a little late");
    expect(mail.text).toContain("What happens next: nothing more is bought for this birthday, and we'll start on Mom's next occasion as usual.");
    expect(mail.text).not.toMatch(/couldn't buy|No gift was chosen/);
  });

  it("drops the store or the amount when it isn't known, rather than inventing it", () => {
    const mail = TEMPLATES.store_cancelled_late({ ...s().data, gifts: [{ title: "Mug" }] }, s().links);
    expect(mail.text).toContain("We're sorry. The store cancelled the Mug for Mom's birthday");
    expect(mail.text).toContain("The whole charge is refunded to your card, fee included. It can take 5 to 10 days to show.");
    expect(mail.text).not.toMatch(/\$\d/);
  });

  it("several gifts: one email with a row each", () => {
    const gifts = [
      { title: "Mug", store: "Walmart", card: { totalText: "$42.18" } },
      { title: "Apron" },
    ];
    const mail = TEMPLATES.store_cancelled_late({ ...s().data, gifts }, s().links);
    expect(mail.subject).toBe("Sorry, the store cancelled 2 of Mom's gifts");
    expect(mail.text).toContain("- Mug (Walmart cancelled it. The whole charge, $42.18, is refunded to your card, fee included. It can take 5 to 10 days to show.)");
    expect(mail.text).toContain("- Apron (The store cancelled it. The whole charge is refunded to your card, fee included. It can take 5 to 10 days to show.)");
    expect(mail.text).toContain("It's too late for us to ship other gifts in time.");
  });
});

describe("failed_several with store-cancelled gifts (bought, then refunded)", () => {
  const s = () => SAMPLE_DATA.failed_several;
  const row = (title: string, refunded = false) => ({ title, detail: "d", action: "a", url: "https://example.com/f", ...(refunded ? { refunded: true } : {}) });

  it("all cancelled by the store: says so and the money is back, never 'not charged' or 'couldn't be bought'", () => {
    const mail = TEMPLATES.failed_several({ ...s().data, tried: 2, failed: [row("Mug", true), row("Apron", true)] }, s().links);
    expect(mail.subject).toBe("Sorry, the store cancelled 2 of Mom's birthday gifts");
    expect(mail.text).toContain("We're sorry. The store cancelled 2 of the gifts we ordered for Mom's birthday on Saturday, March 14. The whole charge for them is refunded to your card, fee included.");
    expect(mail.text).not.toMatch(/haven't been charged|couldn't be bought/);
  });

  it("mixed: the not-charged sentence covers only the others", () => {
    const mail = TEMPLATES.failed_several({ ...s().data, tried: 3, failed: [row("Mug", true), row("Apron")] }, s().links);
    expect(mail.subject).toBe("Sorry, 2 of Mom's birthday gifts need another choice");
    expect(mail.text).toContain(
      "We're sorry. Of the gifts we tried for Mom's birthday on Saturday, March 14, the store cancelled 1 and 1 didn't go through. The whole charge for the cancelled gift is refunded to your card, fee included, and you haven't been charged for the other.",
    );
    expect(mail.text).not.toMatch(/couldn't be bought/);
  });
});

describe("late again, after good news", () => {
  it("gift_late says again in the subject and the first line", () => {
    const s = SAMPLE_DATA.gift_late;
    const mail = TEMPLATES.gift_late({ ...s.data, again: true }, s.links);
    expect(mail.subject).toBe("Mom's gift may be late again");
    expect(mail.text).toContain("We're sorry, this changed again.");
    expect(TEMPLATES.gift_late(s.data, s.links).text).not.toContain("again");
  });

  it("the summary's row says again", () => {
    const item = { kind: "late" as const, personName: "Mom", occasion: "birthday", dateText: "Saturday, March 14", title: "Mug", expectedText: "Mon, Mar 16", daysLate: 2 };
    expect(TEMPLATES.tracking_news({ items: [{ ...item, again: true }, { ...item, title: "Vase" }] }, {}).text).toContain("Mug may arrive late again");
    expect(TEMPLATES.tracking_news({ items: [item, { ...item, title: "Vase" }] }, {}).text).not.toContain("again");
  });
});

describe("gift_late (one gift may arrive after the occasion)", () => {
  const s = () => SAMPLE_DATA.gift_late;

  it("says sorry, the dates, that it can't be cancelled, the options and the one button", () => {
    const mail = TEMPLATES.gift_late(s().data, s().links);
    expect(mail.subject).toBe("Mom's gift may arrive after their birthday");
    expect(mail.html).toContain("gift may arrive after their birthday");
    expect(mail.text).toContain(
      "We're sorry. The Cozy throw blanket for Mom's birthday on Saturday, March 14 is now expected Monday, March 16, two days late.",
    );
    expect(mail.text).toContain("It's already on its way, so it can't be cancelled.");
    expect(mail.text).toContain("- Keep it (Nothing to do. It arrives Monday, March 16.)");
    expect(mail.text).toContain("- Get something locally for the day (Then return the Cozy throw blanket once it arrives, if you like.)");
    expect(mail.text).toContain("It already arrived: https://example.com/rounds/r1");
    expect(mail.text).toContain("What happens next: we keep watching it. If it's back on time, we'll let you know.");
  });

  it("one day late, and a holiday keeps its name", () => {
    const mail = TEMPLATES.gift_late({ ...s().data, occasion: "Christmas", daysLate: 1 }, s().links);
    expect(mail.subject).toBe("Mom's gift may arrive after Christmas");
    expect(mail.text).toContain("one day late.");
  });

  it("no button when the gift hasn't shipped", () => {
    const mail = TEMPLATES.gift_late(s().data, {});
    expect(mail.text).not.toContain("It already arrived");
    expect(emailBody(mail.html).match(/background:#0f766e/g) ?? []).toHaveLength(0);
  });
});

describe("gift_on_time (a late gift is back on time)", () => {
  it("good news, the new date, nothing to do, a link to the gift", () => {
    const s = SAMPLE_DATA.gift_on_time;
    const mail = TEMPLATES.gift_on_time(s.data, s.links);
    expect(mail.subject).toBe("Good news: Mom's gift is back on time");
    expect(mail.text).toContain("The Cozy throw blanket is now expected Friday, March 13, in time for Mom's birthday on Saturday, March 14.");
    expect(mail.text).toContain("There's nothing you need to do.");
    expect(mail.text).toContain(`See Mom's gift: ${s.links.open}`);
  });
});

describe("gift_shipped (a bought gift is on its way)", () => {
  const s = () => SAMPLE_DATA.gift_shipped;
  const UPS = "https://www.ups.com/track?tracknum=1Z999AA10123456784";
  type Gift = Parameters<typeof TEMPLATES.gift_shipped>[0]["gifts"][number];
  const one = (over: Partial<Gift>) => TEMPLATES.gift_shipped({ ...s().data, gifts: [{ ...s().data.gifts[0], ...over }] }, s().links);

  it("names the gift, who it's for, the carrier and the expected day, with a Track button", () => {
    const mail = TEMPLATES.gift_shipped(s().data, s().links);
    expect(mail.subject).toBe("Mom's gift has shipped");
    expect(mail.text).toContain("The Cozy throw blanket for Mom's birthday on Saturday, March 14 has shipped with UPS.");
    expect(mail.text).toContain("It's expected Thursday, March 12.");
    expect(mail.html).toContain(`href="${UPS}"`);
    expect(mail.text).toContain(`Track the package: ${UPS}`);
    expect(mail.text).toContain(`See Mom's gift: ${s().links.open}`);
    expect(mail.text).toContain("What happens next: we'll let you know if it may be late, and when it arrives.");
    expect(mail.text).not.toMatch(/(she|her)/);
  });

  it("says when the store's range is all we have", () => {
    const mail = one({ expectedText: "Friday, March 13", usual: true });
    expect(mail.text).toContain("It usually arrives by Friday, March 13.");
  });

  it("a gift expected after the occasion says so plainly, and doesn't promise to warn about lateness", () => {
    const late = one({ expectedText: "Monday, March 16", late: true });
    expect(late.text).toContain("It's expected Monday, March 16, after Mom's birthday.");
    expect(late.text).toContain("What happens next: we'll let you know when it arrives.");
    expect(late.text).not.toContain("may be late");
    expect(one({ expectedText: undefined, late: true }).text).toContain("It's expected to arrive after Mom's birthday.");
  });

  it("a split shipment lists each package with its carrier and tracking link, and no button", () => {
    const mail = one({ packages: [{ carrierText: "UPS", trackUrl: UPS }, { carrierText: "USPS", trackUrl: "https://tools.usps.com/x" }, { carrierText: "FedEx" }] });
    expect(mail.text).toContain("has shipped in 3 packages.");
    expect(mail.text).toContain(`Track package 1: ${UPS}`);
    expect(mail.text).toContain("Track package 2: https://tools.usps.com/x");
    expect(mail.text).toContain("Package 1 · UPS");
    expect(mail.text).toContain("Package 3 · FedEx");
    expect(mail.text).toContain("No tracking link");
    expect(emailBody(mail.html).match(/background:#0f766e/g) ?? []).toHaveLength(0);
  });

  it("without a tracking link, no button and says so; without a carrier or date, leaves them out", () => {
    const giftTitle = s().data.gifts[0].giftTitle;
    const mail = one({ giftTitle, packages: [], expectedText: undefined });
    expect(mail.text).toContain("The Cozy throw blanket for Mom's birthday on Saturday, March 14 has shipped.");
    expect(mail.text).toContain("There's no tracking link for it. You can see where it is on Mom's page.");
    expect(mail.text).not.toContain("expected");
    expect(emailBody(mail.html).match(/background:#0f766e/g) ?? []).toHaveLength(0);
    const noLink = one({ packages: [{ carrierText: "Amazon" }], expectedText: undefined });
    expect(noLink.text).toContain("has shipped with Amazon.");
    expect(noLink.text).toContain("There's no tracking link for it.");
  });

  it("several gifts of a round shipped together: one email, each gift with its carrier, day and tracking link", () => {
    const mail = TEMPLATES.gift_shipped(
      {
        ...s().data,
        gifts: [
          { giftTitle: "Cozy throw blanket", packages: [{ carrierText: "UPS", trackUrl: UPS }], expectedText: "Thursday, March 12" },
          {
            giftTitle: "Reading lamp",
            packages: [{ carrierText: "USPS", trackUrl: "https://tools.usps.com/x" }, { carrierText: "FedEx" }],
            expectedText: "Friday, March 13",
            usual: true,
          },
        ],
      },
      s().links,
    );
    expect(mail.subject).toBe("Mom's gifts have shipped");
    expect(mail.text).toContain("Your two gifts for Mom's birthday on Saturday, March 14 have shipped.");
    expect(mail.text).toContain("Cozy throw blanket");
    expect(mail.text).toContain("UPS · Expected Thursday, March 12");
    expect(mail.text).toContain(`Track it: ${UPS}`);
    expect(mail.text).toContain("In two packages · Package 2: no tracking link · Usually arrives by Friday, March 13");
    expect(mail.text).toContain("Track package 1: https://tools.usps.com/x");
    expect(mail.text).not.toContain("Track package 2");
    expect(mail.text).toContain(`See Mom's gifts: ${s().links.open}`);
    expect(mail.text).toContain("What happens next: we'll let you know if any may be late, and when they arrive.");
    expect(emailBody(mail.html).match(/background:#0f766e/g) ?? []).toHaveLength(0);
  });

  it("several gifts: a late one says so on its own line; with no tracking link it says that", () => {
    const mail = TEMPLATES.gift_shipped(
      {
        ...s().data,
        gifts: [
          { giftTitle: "Cozy throw blanket", packages: [{ carrierText: "UPS", trackUrl: UPS }], expectedText: "Monday, March 16", late: true },
          { giftTitle: "Reading lamp", packages: [], late: true },
        ],
      },
      s().links,
    );
    expect(mail.text).toContain("UPS · Expected Monday, March 16, after Mom's birthday");
    expect(mail.text).toContain("No tracking link · Expected to arrive after Mom's birthday");
    expect(mail.text).toContain("What happens next: we'll let you know when they arrive.");
    expect(mail.text).not.toContain("may be late");
  });

  it("several gifts, one late and one on time: the footer doesn't promise a lateness warning", () => {
    const mail = TEMPLATES.gift_shipped(
      {
        ...s().data,
        gifts: [
          { giftTitle: "Cozy throw blanket", packages: [{ carrierText: "UPS", trackUrl: UPS }], expectedText: "Thursday, March 12" },
          { giftTitle: "Reading lamp", packages: [{ carrierText: "UPS", trackUrl: UPS }], expectedText: "Monday, March 16", late: true },
        ],
      },
      s().links,
    );
    expect(mail.text).toContain("What happens next: we'll let you know when they arrive.");
    expect(mail.text).not.toContain("may be late");
  });
});

describe("delivered (every gift of the occasion arrived)", () => {
  it("names each gift with its date, links to the round, and says what happens next without a gender", () => {
    const s = SAMPLE_DATA.delivered;
    const mail = TEMPLATES.delivered(s.data, s.links);
    expect(mail.subject).toBe("Mom's gift was delivered");
    expect(mail.text).toContain("Everything you chose for Mom's birthday on Saturday, March 14 has arrived.");
    expect(mail.text).toContain("Cozy throw blanket");
    expect(mail.text).toContain("Delivered Friday, March 13");
    expect(mail.text).toContain("Delivered Saturday, March 14");
    expect(mail.text).toContain(`See Mom's gift: ${s.links.open}`);
    expect(mail.text).toContain("What happens next: after the occasion we'll ask how they liked it.");
    expect(mail.text).not.toMatch(/(she|her)/);
  });
});

describe("reaction_prompt (how the gifts went over)", () => {
  const s = SAMPLE_DATA.reaction_prompt;
  it("lists each gift with its own four links, in html and text", () => {
    const mail = TEMPLATES.reaction_prompt(s.data, s.links);
    expect(mail.subject).toBe("How did Mom like the gifts?");
    expect(emailBody(mail.html).match(/<a[\s>]/g)).toHaveLength(8);
    for (const label of ["Loved it", "Liked it", "Meh", "Returned it"]) expect(mail.html.split(`>${label}</a>`)).toHaveLength(3);
    const at = (u: string) => mail.text.indexOf(u);
    expect(at(`Returned it: ${s.links.returned0}`)).toBeGreaterThan(at("Cozy throw blanket"));
    expect(at(`Returned it: ${s.links.returned0}`)).toBeLessThan(at("Reading lamp"));
    expect(at(`Loved it: ${s.links.loved1}`)).toBeGreaterThan(at("Reading lamp"));
    expect(mail.text).toContain("You can skip any gift. Nothing is saved until you tap Save.");
  });
  it("says whose occasion each gift was for only when there are several, and what answering is for", () => {
    const [mom] = s.data.rounds;
    const dad = { personName: "Dad", occasion: "anniversary", dateText: "Monday, March 16", gifts: [{ title: "Tea" }] };
    const one = TEMPLATES.reaction_prompt(s.data, s.links);
    expect(one.text).toContain("- Cozy throw blanket\n");
    expect(one.text).not.toMatch(/better/);
    expect(one.text).toContain("It helps us choose next time.");
    const links = { ...s.links, loved2: "https://x.test/l", liked2: "https://x.test/k", meh2: "https://x.test/m", returned2: "https://x.test/r" };
    const several = TEMPLATES.reaction_prompt({ rounds: [mom, dad] }, links);
    expect(several.subject).toBe("How did your gifts go over?");
    expect(several.html).toContain(">How did your gifts go over?</h1>");
    expect(several.text).toContain("- Reading lamp (Mom's birthday, Saturday, March 14)");
    expect(several.text).toContain("- Tea (Dad's anniversary, Monday, March 16)\n  Loved it: https://x.test/l");
  });
  it("one gift: says the gift, escapes its title, and needs every link", () => {
    const data = { rounds: [{ ...s.data.rounds[0], gifts: [{ title: '<b>&"' }] }] };
    const mail = TEMPLATES.reaction_prompt(data, s.links);
    expect(mail.subject).toBe("How did Mom like the gift?");
    expect(mail.html).toContain("&lt;b&gt;&amp;&quot;");
    expect(mail.html).not.toContain("<b>");
    expect(() => TEMPLATES.reaction_prompt(data, {})).toThrow("No link for answer loved0");
  });
});

describe("tracking_news (one daily summary of a buyer's gift news)", () => {
  const s = () => SAMPLE_DATA.tracking_news;

  it("bad news first with an apology, a row each, the arrived link on shipped late gifts, what you can do", () => {
    const mail = TEMPLATES.tracking_news(s().data, s().links);
    expect(mail.subject).toBe("Updates on 3 of your gifts");
    expect(mail.text).toContain("We're sorry, two of your gifts have bad news. One has good news.");
    const late = mail.text.indexOf("- Cozy throw blanket may arrive late");
    const cancelled = mail.text.indexOf("- The store cancelled the Reading lamp");
    const onTime = mail.text.indexOf("- Good news: the Tea sampler is back on time");
    expect(late).toBeGreaterThan(-1);
    expect(cancelled).toBeGreaterThan(late);
    expect(onTime).toBeGreaterThan(cancelled);
    expect(mail.text).toContain(
      "(For Mom's birthday on Saturday, March 14. Now expected Monday, March 16, two days late. It's on its way and can't be cancelled.)",
    );
    expect(mail.text).toContain("It already arrived: https://example.com/rounds/r1");
    expect(mail.text).toContain("(For Mom's birthday on Saturday, March 14. The whole charge, $34.50, is refunded to your card, fee included. It can take 5 to 10 days to show. It's too late to ship another in time.)");
    expect(mail.text).toContain("(For Dad's birthday on Friday, March 20. Now expected Wednesday, March 18.)");
    expect(mail.text).toContain(
      "What you can do for a late or cancelled gift: keep a late one (nothing to do), or get something locally for the day and return the late one once it arrives. Nothing more is bought for these occasions.",
    );
    expect(emailBody(mail.html).match(/background:#0f766e/g) ?? []).toHaveLength(0);
  });

  it("only good news: no apology and nothing to do", () => {
    const items = s().data.items.filter((i) => i.kind === "on_time");
    const mail = TEMPLATES.tracking_news({ items: [...items, { ...items[0], title: "Mug" }] }, {});
    expect(mail.subject).toBe("Updates on 2 of your gifts");
    expect(mail.text).toContain("Good news: two of your gifts are back on time. There's nothing you need to do.");
    expect(mail.text).not.toMatch(/sorry|What you can do/);
  });

  it("a placed late gift has no arrived link, and money not known is never guessed", () => {
    const items = s().data.items.map((i) => (i.kind === "late" ? { ...i, url: undefined } : i.kind === "cancelled" ? { ...i, card: {} } : i));
    const mail = TEMPLATES.tracking_news({ items }, {});
    expect(mail.text).not.toContain("It already arrived");
    expect(mail.text).toContain("The whole charge is refunded to your card, fee included. It can take 5 to 10 days to show.");
    expect(mail.text).not.toContain("$34.50");
  });
});

// ─── T129: one email a morning, layout A (design/mockups/morning-email.html) ───

describe("renderMorning", () => {
  const occ = (personName: string, dateText = "Fri, Dec 25", occasion = "Christmas") => ({ personName, occasion, dateText });
  const ideas = SAMPLE_DATA.reminder.data.ideas;
  const pickLinks = (who: string) => ({
    choose: `https://giftsaf.com/rounds/${who}`,
    buy0: `https://giftsaf.com/rounds/${who}/buy?ideas=i0`,
    buy1: `https://giftsaf.com/rounds/${who}/buy?ideas=i1`,
    buy2: `https://giftsaf.com/rounds/${who}/buy?ideas=i2`,
  });
  const reminder = (who: string): MorningPart => ({ kind: "reminder", data: { ...occ(who), ideas }, links: pickLinks(who) });
  const finalNotice = (who: string): MorningPart => ({
    kind: "final_notice",
    data: { ...occ(who), ideas, orderByText: "Tue, Dec 15" },
    links: pickLinks(who),
  });
  const skipped = (who: string, dateText?: string, occasion?: string): MorningPart => ({
    kind: "skipped",
    data: occ(who, dateText, occasion),
    links: { open: `https://giftsaf.com/a/skipped-${who}` },
  });
  const noIdeas = (who: string): MorningPart => ({
    kind: "no_ideas",
    data: { personName: who, again: false },
    links: { questions: `https://giftsaf.com/a/questions-${who}` },
  });
  const buttons = (html: string) => emailBody(html).match(/background:#0f766e/g) ?? [];

  it("layout A: one reminder and four skips (AC-1, AC-3)", () => {
    const mail = renderMorning([reminder("Jimmy"), skipped("Katie"), skipped("Callie"), skipped("Mom"), skipped("Eric")]);
    expect(mail.subject).toBe("Pick Jimmy's Christmas gift, and no gift for 4 others");
    expect(mail.text.split("\n")[0]).toBe("1 gift to pick, 4 with no gift");
    expect(mail.text).toContain("Here's everything for today in one email.");
    expect(mail.text).toContain("Jimmy's Christmas, Fri, Dec 25: pick a gift");
    expect(mail.text).toContain("No gift this time: Katie, Callie, Mom, Eric");
    for (const who of ["Katie", "Callie", "Mom", "Eric"]) {
      expect(mail.text).toContain(`Open ${who}'s page ›: https://giftsaf.com/a/skipped-${who}`);
    }
    expect(mail.text.match(/haven't been charged/g)).toHaveLength(1);
    expect(mail.text).toContain(
      "No gift was chosen for these people's Christmas on Fri, Dec 25, so we didn't buy anything and you haven't been charged.",
    );
    expect(mail.text).toContain(
      "What happens next: you can still pick something up yourself. We'll be in touch before each person's next occasion.",
    );
    expect(buttons(mail.html)).toHaveLength(1);
  });

  it("picks first; only the first pick has the button (AC-4)", () => {
    const mail = renderMorning([finalNotice("Ann"), reminder("Bob"), skipped("Cy")]);
    const html = emailBody(mail.html);
    expect(buttons(mail.html)).toHaveLength(1);
    expect(html).toMatch(/<a href="https:\/\/giftsaf.com\/rounds\/Ann" style="display:inline-block;background:#0f766e/);
    expect(mail.text).toContain("Pick a gift for Bob ›: https://giftsaf.com/rounds/Bob");
    expect(mail.text).toContain("Ann's Christmas, Fri, Dec 25: last chance to pick");
    expect(mail.subject).toBe("Pick gifts for Ann and 1 other, and no gift for Cy");
    expect(mail.text.split("\n")[0]).toBe("2 gifts to pick, 1 with no gift");
    const at = (s: string) => mail.text.indexOf(s);
    expect(at("Ann's Christmas")).toBeLessThan(at("Bob's Christmas"));
    expect(at("Bob's Christmas")).toBeLessThan(at("No gift this time: Cy"));
  });

  it("skips on different days list each occasion", () => {
    const mail = renderMorning([skipped("Katie"), skipped("Dad", "Sat, Jan 9", "birthday")]);
    expect(mail.subject).toBe("No gift this time for Katie and Dad");
    expect(mail.text).toContain("No gift was chosen for these occasions, so we didn't buy anything and you haven't been charged.");
    expect(mail.text).toContain("- Katie (Christmas, Fri, Dec 25)");
    expect(mail.text).toContain("- Dad (birthday, Sat, Jan 9)");
  });

  it("no-ideas items link their questions", () => {
    const mail = renderMorning([noIdeas("Mom"), noIdeas("Dad"), skipped("Katie")]);
    expect(mail.text).toContain("No gift ideas yet: Mom, Dad");
    expect(mail.text).toContain("We're sorry. We don't have gift ideas for these people yet. You haven't been charged.");
    expect(mail.text).toContain("Tell us more about Mom ›: https://giftsaf.com/a/questions-Mom");
    expect(mail.text).toContain("Tell us more about Dad ›: https://giftsaf.com/a/questions-Dad");
    expect(mail.text.split("\n")[0]).toBe("2 with no ideas yet, 1 with no gift");
  });

  it("names up to two people and counts the rest", () => {
    const mail = renderMorning([skipped("Katie"), skipped("Callie"), skipped("Mom"), skipped("Eric")]);
    expect(mail.subject).toBe("No gift this time for Katie, Callie and 2 others");
  });
});

describe("renderEmail sections", () => {
  it("throws when more than one button is set", () => {
    const button = { label: "Go", url: "https://giftsaf.com/x" };
    expect(() =>
      renderEmail({ heading: "H", paragraphs: [], button, sections: [{ title: "S", parts: { paragraphs: [], button } }] }),
    ).toThrow(/one button/);
  });

  it("renders each section's title in html and text, the first without a rule", () => {
    const mail = renderEmail({
      heading: "H",
      paragraphs: ["Intro"],
      sections: [
        { title: "First", parts: { paragraphs: ["a"] } },
        { title: "Second", parts: { paragraphs: ["b"] } },
      ],
    });
    expect(mail.text).toContain("First\n\na");
    expect(mail.html).toContain('<h2 style="margin:8px 0 12px;padding-top:0;');
    expect(mail.html).toContain("border-top:2px solid #e4e4e7");
  });
});
