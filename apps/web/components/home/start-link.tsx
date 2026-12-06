import Link from "next/link";
import { Button } from "@/components/ui/button";

// The way into the app from the public pages. While the concierge is open it
// leads to sign-up and then Give; while it's closed, the list is all there is.
export function StartLink({ open, variant, className }: { open: boolean; variant: "default" | "secondary"; className?: string }) {
  return (
    <Button asChild variant={variant} className={className}>
      <Link href={open ? "/auth/sign-up?next=/give" : "/auth/sign-up"}>{open ? "Get started free" : "Start a list free"}</Link>
    </Button>
  );
}
