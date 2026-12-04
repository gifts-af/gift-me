"use client";

import { useState } from "react";
import { CAPTURE_READ_OFF, captureReadNotice } from "@gifts-af/core";
import { Button } from "@/components/ui/button";
import type { Profile, SaveResult } from "@/modules/concierge";

// The unread-captures line on What we know, with "Read it now" when paid features are on (ALL-94).

type Action = (previous: null, formData: FormData) => Promise<SaveResult>;

export function ReadCaptures({
  personId,
  unread,
  captureRead,
  action,
}: {
  personId: string;
  unread: number;
  captureRead: Profile["captureRead"];
  /** `readCapturesAction` */
  action: Action;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (unread === 0) return null;

  async function read() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const form = new FormData();
    form.set("personId", personId);
    let result: SaveResult;
    try {
      result = await action(null, form);
    } catch {
      result = { ok: false, error: "That didn't work. Try again." };
    }
    setBusy(false);
    if (!result.ok) setError(result.error);
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="text-[13px] text-muted-foreground">
        {unread === 1 ? "1 capture hasn't been read." : `${unread} captures haven't been read.`}
      </p>
      {captureRead ? (
        <>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void read()}>
            {unread === 1 ? "Read it now" : "Read them now"}
          </Button>
          <p role="note" className="w-full rounded-md bg-warning-soft px-2.5 py-1.5 text-[13px] text-warning">
            {captureReadNotice(captureRead.estimateCents)}
          </p>
        </>
      ) : (
        <p className="w-full text-[13px] text-muted-foreground">{CAPTURE_READ_OFF}</p>
      )}
      {error && (
        <p role="alert" className="w-full text-[13px] text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
