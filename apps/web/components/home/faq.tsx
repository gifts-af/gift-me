import type { Faq } from "@/lib/faq";

// The home page's questions (lib/faq.ts). Native <details>, so every answer is in the page's
// HTML for search engines and AI, each starts closed, and the keyboard and screen readers work
// with no script. The + / – shows it opens.
export function FaqSection({ faq }: { faq: Faq[] }) {
  return (
    <section aria-labelledby="faq-heading" className="border-t">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-2 px-4 py-10 md:px-8 md:py-16">
        <p className="text-[12px] font-extrabold uppercase tracking-wider text-primary">Questions</p>
        <h2 id="faq-heading" className="mb-3 text-[26px] font-extrabold leading-[1.15] tracking-tight md:text-[30px]">
          What people ask about GiftsAF
        </h2>
        {faq.map((f) => (
          <details key={f.question} className="group rounded-2xl border bg-card text-card-foreground">
            <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-4 py-3 text-[16px] font-bold hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
              <span>{f.question}</span>
              <span
                aria-hidden="true"
                className="grid size-6 shrink-0 place-items-center rounded-full bg-primary/15 text-[16px] font-extrabold leading-none text-foreground"
              >
                <span className="group-open:hidden">+</span>
                <span className="hidden group-open:inline">–</span>
              </span>
            </summary>
            <div className="flex flex-col gap-2 px-4 pb-4 text-[15px] leading-relaxed text-muted-foreground">
              {f.answer.map((b, i) =>
                b.kind === "p" ? (
                  <p key={i}>{b.text}</p>
                ) : (
                  <ul key={i} className="ml-5 list-disc">
                    {b.items.map((item, j) => (
                      <li key={j}>
                        {item.lead && <b className="text-foreground">{item.lead}</b>}
                        {item.text}
                      </li>
                    ))}
                  </ul>
                ),
              )}
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}
