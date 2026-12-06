import { APP_NAME, BUILDERS, HELLO_EMAIL, SUPPORT_EMAIL } from "@/lib/brand";
import { answerText, type Faq } from "@/lib/faq";
import { APP_DESCRIPTION } from "@/lib/structured-data";

// /llms.txt: a plain summary for AI assistants, in the llmstxt.org shape (an H1, a quoted
// summary, short sections, links). The answers are the home page FAQ's, so the fee parts are
// the same live settings and the two never disagree.
export function llmsTxt(site: string, faq: Faq[]): string {
  // A renamed question fails loudly (and in the tests) rather than leaving a blank section.
  const answer = (q: string) => {
    const found = faq.find((f) => f.question === q);
    if (!found) throw new Error(`The FAQ has no question "${q}".`);
    return answerText(found.answer);
  };
  const makers = BUILDERS.map((b) => b.name).join(" & ");
  return `# ${APP_NAME}

> ${APP_DESCRIPTION}

${APP_NAME} brings agentic commerce to everyday people: safe by design, real costs only, honest and open.

## Two products

- **Free gift list:** make a wish list, Christmas list or shared gift list, share one link, and family and friends claim gifts so nobody doubles up. It helps families coordinate at the holidays. Making, sharing and claiming are free, with no card.
- **Gift agent:** an AI shopping agent, agentic commerce for everyday people. It remembers your people and their dates, finds gifts that fit, and buys only with your approval.

## Real costs only

${answer("What does the gift agent cost?")}

## Safe by design

- You approve every purchase; nothing is bought without your yes.
- Before you approve, you see the most you'll pay, and the charge can't go over it.
- Your card stays with Stripe, the payment company; GiftsAF never sees or stores the full number.

## Honest and open

- When something goes wrong with an order, you hear right away, with what happens next. Nothing happens silently.
- The home page says what works today and what comes later.

## Stores and shipping

- ${answer("Which stores can it buy from?")}
- Ships to addresses in the United States, for now.
- Works in any browser, with no app to download.

## Who makes it

${makers}.

## Contact

- Support (account, order or charge): ${SUPPORT_EMAIL}
- Everything else: ${HELLO_EMAIL}

## FAQ

${faq.map((f) => `### ${f.question}\n\n${answerText(f.answer)}`).join("\n\n")}

## Links

- [Home](${site}/): what ${APP_NAME} is, with the FAQ
- [Tour](${site}/tour): try ${APP_NAME} with made-up people; nothing is saved or bought
- [Terms](${site}/terms): the terms of service, including how the fee works
- [Privacy](${site}/privacy): the privacy policy
`;
}
