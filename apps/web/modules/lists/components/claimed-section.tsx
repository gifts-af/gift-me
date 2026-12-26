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

/**
 * Gifts revealed after past occasions, at the very bottom of a list (planning decision 73).
 * Read only: an archived gift can't be claimed or unclaimed. Nothing shows until there's one.
 */
export default function ClaimedSection({ groups }: { groups: ArchiveGroup[] }) {
  if (groups.length === 0) return null;
  return (
    <section aria-labelledby="claimed-heading" className="mt-10 border-t pt-6">
      <h2 id="claimed-heading" className="text-lg font-semibold">
        Claimed
      </h2>
      {groups.map((group) => (
        <div key={group.label} className="mt-4">
          <h3 className="text-[15px] font-medium text-muted-foreground">{group.label}</h3>
          <ul className="mt-2 flex flex-col gap-2">
            {group.gifts.map((gift) => (
              <ArchivedGiftRow key={gift.id} gift={gift} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
