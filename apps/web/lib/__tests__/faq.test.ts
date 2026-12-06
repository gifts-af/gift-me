import { describe, expect, it } from "vitest";
import { answerText, homeFaq } from "@/lib/faq";
import { llmsTxt } from "@/lib/llms-txt";
import { homeStructuredData, jsonLdHtml } from "@/lib/structured-data";

const fee = { totalCents: 777, orderingCents: 111, aiCents: 22, hostingCents: 33, cardCents: 611, cardBps: 450, cardFixedCents: 44 };
const cost = (live: Parameters<typeof homeFaq>[0]) =>
  answerText(homeFaq(live).find((f) => f.question === "What does the gift agent cost?")!.answer);

describe("home FAQ", () => {
  it("asks the 14 approved questions in order", () => {
    expect(homeFaq(null).map((f) => f.question)).toEqual([
      "What is GiftsAF?",
      "Is GiftsAF free?",
      "How does the free gift list help at the holidays?",
      "Is GiftsAF an AI shopping agent?",
      "How is GiftsAF different from AI gift finder apps?",
      "How does the gift agent work?",
      "Does it ever buy something without asking me?",
      "What does the gift agent cost?",
      "Is my card safe?",
      "Which stores can it buy from?",
      "Where can gifts be shipped?",
      "Do I need to download an app?",
      "What if something goes wrong with an order?",
      "How do I get help?",
    ]);
  });

  it("the cost answer shows the settings' numbers, and drops them when there are none (T23)", () => {
    const live = cost({ goodsCents: 2500, fee });
    for (const s of ["the store order: $1.11", "the AI that finds ideas: 22¢", "running the app: 33¢", "4.5% + 44¢", "On a $25 gift the fee comes to $7.77"]) {
      expect(live).toContain(s);
    }
    expect(cost(null)).not.toMatch(/\d/);
  });

  it("the FAQPage data and /llms.txt carry the same answers", () => {
    const faq = homeFaq({ goodsCents: 2500, fee });
    const [page, org] = homeStructuredData("https://x.test", faq) as { mainEntity?: { name: string; acceptedAnswer: { text: string } }[]; founder?: { name: string }[] }[];
    expect(page.mainEntity!.map((q) => [q.name, q.acceptedAnswer.text])).toEqual(faq.map((f) => [f.question, answerText(f.answer)]));
    expect(org.founder!.map((f) => f.name)).toEqual(["James Allen", "Aaron Allen"]);
    expect(jsonLdHtml({ a: "</script>" })).not.toContain("<");
    const txt = llmsTxt("https://x.test", faq);
    expect(txt).toMatch(/^# GiftsAF\n\n> /);
    expect(txt).toContain("James Allen & Aaron Allen");
    expect(txt).toContain("$7.77");
  });
});
