// What someone without the concierge sees where it would be, while it isn't
// taking new people. No button: there's nothing to ask for.
export function ConciergeClosed() {
  return (
    <div role="status" className="max-w-2xl rounded-lg border bg-card p-4 text-[15px]">
      <b className="block text-[16px]">The concierge isn&apos;t taking new people right now</b>
      <span className="text-muted-foreground">Your people and lists are free as always.</span>
    </div>
  );
}
