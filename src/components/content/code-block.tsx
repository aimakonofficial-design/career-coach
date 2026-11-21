import { cn } from "@/lib/utils";

/** Code is always rendered as text. Long lines scroll inside the block, never the page. */
export function CodeBlock({
  code,
  label,
  className,
}: {
  code: string;
  label?: string;
  className?: string;
}) {
  return (
    <pre
      aria-label={label}
      tabIndex={0}
      className={cn(
        "bg-muted max-w-full overflow-x-auto rounded-lg border p-3 font-mono text-sm leading-relaxed",
        className,
      )}
    >
      <code>{code}</code>
    </pre>
  );
}
