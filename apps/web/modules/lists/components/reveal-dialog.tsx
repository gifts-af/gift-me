"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { ArchivedGift } from "../lib/reveal-view";
import { ArchivedGiftRow } from "./claimed-section";
import Modal from "./modal";

type Props = {
  greeting: string;
  gifts: ArchivedGift[];
  /** Gifts left on the live list. Not "unclaimed": that count would give away claims made since. */
  stillOnList: number;
  onSeen: () => Promise<void>;
};

const nudge = (n: number) =>
  `${n === 1 ? "1 gift is" : `${n} gifts are`} still on your list. Some may have been claimed since; remove any you don't want anymore.`;

/** The welcome back after a reveal, on My list, until it's closed once (planning decision 73). */
export default function RevealDialog({ greeting, gifts, stillOnList, onSeen }: Props) {
  const [open, setOpen] = useState(true);
  if (!open) return null;
  const close = () => {
    setOpen(false);
    void onSeen();
  };
  return (
    <Modal labelledBy="reveal-heading" onClose={close}>
      <h2 id="reveal-heading" className="text-xl font-semibold">
        {greeting}
      </h2>
      <ul className="flex max-h-[50vh] flex-col gap-2 overflow-y-auto">
        {gifts.map((gift) => (
          <ArchivedGiftRow key={gift.id} gift={gift} />
        ))}
      </ul>
      {stillOnList > 0 && <p className="text-[15px] text-muted-foreground">{nudge(stillOnList)}</p>}
      <Button type="button" onClick={close} data-autofocus>
        Review my list
      </Button>
    </Modal>
  );
}
