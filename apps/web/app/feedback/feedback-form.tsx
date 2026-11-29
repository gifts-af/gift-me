"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { submitFeedback } from "./actions";
import { useHumanCheck } from "@/components/human-check";
import Link from "next/link";
import { APP_NAME } from "@/lib/brand";
import { Button } from "@/components/ui/button";

const input =
  "min-h-11 w-full rounded-md border border-input bg-background px-3 py-2.5 text-base font-normal aria-[invalid=true]:border-destructive";

// Used on the feedback page and in the home page's box. The box closes itself,
// so it passes `onSent` and its own closing words.
export function FeedbackForm({
  onSent,
  sentNote,
  question,
  placeholder,
  backHref,
}: {
  onSent?: () => void;
  /** On a page of its own, a way back once it's sent, so nobody is left stranded. */
  backHref?: string;
  sentNote: string;
  question: string;
  placeholder: string;
}) {
  const [result, action, pending] = useActionState(submitFeedback, null);
  const human = useHumanCheck();
  const { reset } = human;
  // A send attempt uses up the token, so fetch a new one before the next try.
  // A form that failed our own checks never reached Cloudflare, so its token is still good.
  useEffect(() => {
    if (result?.status === "error") reset();
  }, [result, reset]);
  // Held in state so a failed send doesn't wipe what they typed (React resets
  // a form's own fields after its action runs).
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("");
  const sent = result?.status === "sent";
  useEffect(() => {
    if (sent) onSent?.();
  }, [sent, onSent]);
  // The button that had focus is gone once sent.
  const thanks = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (sent) thanks.current?.focus();
  }, [sent]);

  if (sent) {
    return (
      <div ref={thanks} tabIndex={-1} role="status" className="flex flex-col gap-1 rounded-2xl bg-accent p-5 text-accent-foreground">
        <p className="text-[18px] font-bold">Thanks. Got it.</p>
        <p className="text-[15px]">{sentNote}</p>
        {backHref && (
          <Button asChild className="mt-3 self-start">
            <Link href={backHref}>Back to {APP_NAME}</Link>
          </Button>
        )}
      </div>
    );
  }

  const errors = result?.status === "invalid" ? result.errors : {};
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <label className="grid gap-1.5 text-[14px] font-semibold" htmlFor="fb-message">
        {question}
        <textarea
          id="fb-message"
          name="message"
          required
          rows={5}
          placeholder={placeholder}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          className={`${input} min-h-32 resize-y`}
          aria-invalid={Boolean(errors.message)}
          aria-describedby={errors.message ? "fb-message-error" : undefined}
        />
        {errors.message && (
          <span id="fb-message-error" className="text-[13px] font-normal text-destructive">
            {errors.message}
          </span>
        )}
      </label>
      <label className="grid gap-1.5 text-[14px] font-semibold" htmlFor="fb-email">
        <span>
          Your email <span className="font-normal text-muted-foreground">Optional, if you&apos;d like a reply</span>
        </span>
        <input
          id="fb-email"
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className={input}
          aria-invalid={Boolean(errors.email)}
          aria-describedby={errors.email ? "fb-email-error" : undefined}
        />
        {errors.email && (
          <span id="fb-email-error" className="text-[13px] font-normal text-destructive">
            {errors.email}
          </span>
        )}
      </label>
      {/* A trap for bots: hidden from people and screen readers. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <input name="website" tabIndex={-1} autoComplete="off" />
      </div>
      {human.widget}
      {result?.status === "error" && (
        <p role="alert" className="text-[14px] text-destructive">
          {result.message}
        </p>
      )}
      <Button
        type="submit"
        disabled={pending || !human.token}
      >
        {pending ? "Sending…" : "Send"}
      </Button>
    </form>
  );
}
