"use client";

import { FeedbackForm } from "@/app/feedback/feedback-form";
import { Button, type ButtonProps } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  useSelfClosingDialog,
} from "@/components/ui/dialog";

// "Send feedback" opens a "sad story" box over the page that emails us
// directly, instead of opening the visitor's email app.
export function FeedbackButton({
  className,
  variant = "secondary",
  size,
  label = "Send feedback",
}: {
  className?: string;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  label?: string;
}) {
  const { open, onOpenChange, closeSoon } = useSelfClosingDialog();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant={variant} size={size} className={className}>
          {label}
        </Button>
      </DialogTrigger>
      <FeedbackDialogContent onSent={closeSoon} />
    </Dialog>
  );
}

// The same box, opened from somewhere that isn't a button (the account menu),
// so a signed-in person sends feedback without leaving the page they're on.
export function FeedbackDialog({ open, onOpenChange, onSent }: { open: boolean; onOpenChange: (open: boolean) => void; onSent: () => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <FeedbackDialogContent onSent={onSent} />
    </Dialog>
  );
}

function FeedbackDialogContent({ onSent }: { onSent: () => void }) {
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Tell us the sad story</DialogTitle>
        <DialogDescription>What broke, or what bugged you? It goes straight to Jim and Aaron.</DialogDescription>
      </DialogHeader>
      <FeedbackForm
        onSent={onSent}
        sentNote="It's in our inbox. This closes itself in a few seconds."
        question="What happened?"
        placeholder="The share link opened a blank page when I…"
      />
    </DialogContent>
  );
}
