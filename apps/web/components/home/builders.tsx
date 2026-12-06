import { BUILDERS } from "@/lib/brand";

// "James & Aaron Allen" (father and son share the surname), each linked to their
// LinkedIn, in BUILDERS' order. The & stays in the surrounding text weight.
export function Builders({ className = "" }: { className?: string }) {
  return (
    <span className="whitespace-nowrap">
      {BUILDERS.map((b, i) => (
        <span key={b.name}>
          {i > 0 && <span className="font-normal"> &amp; </span>}
          <a href={b.linkedin} target="_blank" rel="noopener noreferrer" className={`underline underline-offset-[3px] hover:text-foreground ${className}`}>
            {i < BUILDERS.length - 1 ? b.name.split(" ")[0] : b.name}
          </a>
        </span>
      ))}
    </span>
  );
}
