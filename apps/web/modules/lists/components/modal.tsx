import { useEffect, useRef, type ReactNode } from "react";

export type ModalProps = {
  labelledBy: string;
  describedBy?: string;
  onClose: () => void;
  children?: ReactNode;
};

/**
 * A native <dialog> opened with showModal(): the browser handles the focus
 * trap, Esc, inert background and returning focus to whatever opened it.
 * Rendered only while open, so each opening starts with fresh state.
 * Focus starts on the first control, or on one marked `data-autofocus`.
 */
export default function Modal({ labelledBy, describedBy, onClose, children }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    // No close() on cleanup: unmounting removes it from the top layer anyway,
    // and under StrictMode's re-run a queued `close` event would fire
    // onClose and shut the dialog the moment it opened.
    if (dialog && !dialog.open) {
      dialog.showModal();
      // showModal() focuses the first control; a box whose first control is
      // the risky one marks a safer starting point.
      dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    }
  }, []);

  return (
    <dialog
      ref={ref}
      className="w-[calc(100%-32px)] max-w-md rounded-lg bg-card p-0 text-foreground shadow-xl backdrop:bg-zinc-950/40 dark:backdrop:bg-black/60"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      // Esc fires `cancel` then `close`; route both through onClose so the
      // parent unmounts us rather than leaving a closed dialog in the tree.
      onClose={onClose}
      // A click on the dialog element itself (not its contents) is the backdrop.
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex flex-col gap-4 p-5">{children}</div>
    </dialog>
  );
}
