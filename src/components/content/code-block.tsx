import { cn } from "@/lib/utils";

/**
 * Code is always rendered as text. Long lines scroll inside the block, never the page,
 * so the block is a named region a keyboard user can focus and scroll.
 */
export function CodeBlock({
  code,
  label,
  lang,
  className,
}: {
  code: string;
  /** What this block is, for assistive technology: "Example", "Starter code". */
  label: string;
  lang?: string;
  className?: string;
}) {
  return (
    <pre
      role="region"
      aria-label={label}
      lang={lang}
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
