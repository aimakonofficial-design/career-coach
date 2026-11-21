import type { SanitizedHtml } from "@/content/sanitize";
import type { ContentLocale } from "@/content/types";
import { cn } from "@/lib/utils";

type Props = {
  /** Only HTML that went through the content build's sanitiser can be passed here. */
  html: SanitizedHtml;
  /** The language the text is in, when it differs from the page (English fallback). */
  lang?: ContentLocale;
  className?: string;
};

/**
 * The one place content HTML is put into the page. The `SanitizedHtml` type
 * can only be produced by `sanitizeHtml`, so a raw string cannot reach
 * `dangerouslySetInnerHTML` by accident; ESLint forbids it everywhere else.
 *
 * It is always a `div`, and it must never be rendered inside a `p`, an `a` or
 * an `li`: a browser would let content close such an ancestor and spill into
 * the page around it (decision 0009). Use `ContentList` for a list of items.
 */
export function ContentHtml({ html, lang, className }: Props) {
  return (
    <div
      lang={lang}
      className={cn("content-html min-w-0", className)}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/** A bulleted or numbered list of content items, built from divs so no item sits in an `li`. */
export function ContentList({
  items,
  numbered,
  testId,
}: {
  items: SanitizedHtml[];
  numbered?: boolean;
  testId?: string;
}) {
  return (
    <div
      role="list"
      className="content-list flex flex-col gap-1"
      data-numbered={numbered ? "" : undefined}
      data-testid={testId}
    >
      {items.map((html, index) => (
        <div role="listitem" key={index}>
          <ContentHtml html={html} />
        </div>
      ))}
    </div>
  );
}
