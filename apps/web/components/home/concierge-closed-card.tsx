import { readAccess } from "@/components/concierge-gate";
import { ConciergeClosed } from "@/components/concierge-closed";

/** On Give, under People: the closed card for someone without the concierge. */
export async function ConciergeClosedCard() {
  const state = await readAccess();
  if (!state) {
    return (
      <p role="alert" className="text-[15px] text-muted-foreground">
        We couldn&apos;t check your access. Refresh to try again.
      </p>
    );
  }
  return state.access ? null : <ConciergeClosed />;
}
