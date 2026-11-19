import type { SanitizedHtml } from "@/content/sanitize";
import type { ContentLocale } from "@/content/types";
import { cn } from "@/lib/utils";

type Props = {
  /** Only HTML that went through the content build's sanitiser can be passed here. */
  html: SanitizedHtml;
  /** The language the text is in, when it differs from the page (English fallback). */
  lang?: ContentLocale;
  as?: "div" | "li" | "span";
  className?: string;
};

/**
 * The one place content HTML is put into the page. The `SanitizedHtml` type
 * can only be produced by `sanitizeHtml`, so a raw string cannot reach
 * `dangerouslySetInnerHTML` by accident; ESLint forbids it everywhere else.
 */
export function ContentHtml({ html, lang, as: Tag = "div", className }: Props) {
  return (
    <Tag
      lang={lang}
      className={cn("content-html", className)}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
