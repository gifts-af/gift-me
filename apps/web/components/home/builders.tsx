import { BUILDERS } from "@/lib/brand";

// "James Allen & Aaron Allen", each linked to their LinkedIn, in BUILDERS' order.
export function Builders({ className = "" }: { className?: string }) {
  return (
    <>
      {BUILDERS.map((b, i) => (
        <span key={b.name}>
          {i > 0 && " & "}
          <a href={b.linkedin} target="_blank" rel="noopener noreferrer" className={`underline underline-offset-[3px] hover:text-foreground ${className}`}>
            {b.name}
          </a>
        </span>
      ))}
    </>
  );
}
