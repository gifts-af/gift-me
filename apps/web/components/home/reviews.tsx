// What people say about GiftsAF (owner, 2026-11-28). Real reviews only, shared
// with the person's OK; names are first name and last initial.
export const reviews = [{ quote: "Knocked it out pretty quick. Pretty fun and easy to use.", name: "Dylan S." }];

export function Reviews() {
  if (reviews.length === 0) return null;
  return (
    <section aria-labelledby="reviews-heading" className="border-t">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-10 md:px-8">
        <h2 id="reviews-heading" className="text-[12px] font-extrabold uppercase tracking-wider text-primary">
          What people say
        </h2>
        <div className="grid gap-3 md:grid-cols-3">
          {reviews.map((r) => (
            <figure key={r.name} className="flex flex-col gap-2 rounded-2xl border bg-card p-4 text-card-foreground">
              <blockquote className="text-[17px] font-bold [overflow-wrap:anywhere]">&ldquo;{r.quote}&rdquo;</blockquote>
              <figcaption className="text-[15px] text-muted-foreground">{r.name}</figcaption>
            </figure>
          ))}
        </div>
      </div>
    </section>
  );
}
