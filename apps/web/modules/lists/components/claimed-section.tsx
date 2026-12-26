import { ChevronDown } from "lucide-react";
import { GiftTag } from "@/components/gift-tag";
import type { ArchiveGroup, ArchivedGift } from "../lib/reveal-view";

/** One revealed gift: its photo and "<gift> — from <name>". */
export function ArchivedGiftRow({ gift }: { gift: ArchivedGift }) {
  return (
    <li className="flex items-center gap-3">
      <div className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-md bg-muted">
        {gift.imageUrl ? (
          // Decorative: the name is the text beside it.
          <img src={gift.imageUrl} alt="" className="h-full w-full object-contain" />
        ) : (
          <GiftTag className="w-3/5" />
        )}
      </div>
      <p className="min-w-0 text-[15px]">{`${gift.name} — from ${gift.from}`}</p>
    </li>
  );
}

const count = (n: number) => (n === 1 ? "1 gift" : `${n} gifts`);

/**
 * Gifts revealed after past occasions, at the very bottom of a list (planning decision 73): a
 * dropdown, closed at first, with one dropdown per occasion inside, the newest open. Read only:
 * an archived gift can't be claimed or unclaimed. Nothing shows until there's one.
 */
export default function ClaimedSection({ groups }: { groups: ArchiveGroup[] }) {
  if (groups.length === 0) return null;
  const total = groups.reduce((n, g) => n + g.gifts.length, 0);
  return (
    <section aria-labelledby="claimed-heading" className="mt-10 border-t pt-2">
      <details className="group">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 py-2 [&::-webkit-details-marker]:hidden">
          <h2 id="claimed-heading" className="text-lg font-semibold">
            Gift Archive
          </h2>
          <span className="text-[15px] text-muted-foreground">{count(total)}</span>
          <ChevronDown aria-hidden="true" className="ml-auto size-5 text-muted-foreground transition-transform group-open:rotate-180" />
        </summary>
        <div className="flex flex-col gap-1 pb-2">
          {groups.map((group, i) => (
            // Keyed by label and first gift: two occasions can share a label in one year.
            <details key={`${group.label}-${group.gifts[0]?.id}`} open={i === 0} className="group/occasion rounded-lg border px-3">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
                <h3 className="text-[15px] font-medium">{group.label}</h3>
                <span className="text-[13px] text-muted-foreground">{count(group.gifts.length)}</span>
                <ChevronDown
                  aria-hidden="true"
                  className="ml-auto size-4 text-muted-foreground transition-transform group-open/occasion:rotate-180"
                />
              </summary>
              <ul className="flex flex-col gap-2 pb-3">
                {group.gifts.map((gift) => (
                  <ArchivedGiftRow key={gift.id} gift={gift} />
                ))}
              </ul>
            </details>
          ))}
        </div>
      </details>
    </section>
  );
}
