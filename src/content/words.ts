/**
 * Counts the visible words of an HTML fragment, the one definition the
 * validator uses for the 250-word limit on a screen's `concept` (SPEC section 3):
 * tags and comments are removed, entities decoded, and a word is a run of
 * non-space characters that contains at least one letter or digit. So
 * "state-of-the-art", "don't", "3.14" and "read/write" are one word each, and
 * a dash or an arrow standing alone is none.
 */
import { scanHtml } from "./html-scan";

const blockTags = new Set(
  "p div br li ul ol pre blockquote table tr td th h1 h2 h3 h4 h5 h6 hr section article dl dt dd".split(
    " ",
  ),
);
/** Elements whose text a browser does not show. */
const hiddenElements = new Set(["script", "style"]);

const namedEntities: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  rarr: "→",
  larr: "←",
  times: "×",
  laquo: "«",
  raquo: "»",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’",
  minus: "−",
  le: "≤",
  ge: "≥",
  ne: "≠",
  middot: "·",
  bull: "•",
  copy: "©",
  deg: "°",
};

/** Unknown names and impossible code points are left as written. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] !== "#") return namedEntities[body] ?? namedEntities[body.toLowerCase()] ?? whole;
    const code =
      body[1]?.toLowerCase() === "x" ? parseInt(body.slice(2), 16) : Number(body.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** Block tags separate words; inline tags (<code>, <em>, ...) do not split one. */
export function visibleText(html: string): string {
  let out = "";
  let hidden: string | null = null;
  for (const token of scanHtml(html)) {
    if (token.type === "text" || token.type === "stray") {
      if (hidden === null) out += token.type === "text" ? token.text : "<";
    } else if (token.type === "tag") {
      if (hidden !== null) {
        if (token.closing && token.name === hidden) hidden = null;
      } else if (hiddenElements.has(token.name) && !token.closing) {
        hidden = token.name;
      } else if (blockTags.has(token.name)) {
        out += " ";
      }
    }
  }
  return decodeEntities(out);
}

export function countWords(html: string): number {
  return visibleText(html)
    .split(/\s+/u)
    .filter((token) => /[\p{L}\p{N}]/u.test(token)).length;
}

/** How many "<" in the fragment start no tag (they should have been written &lt;). */
export const countStrayLessThan = (html: string): number =>
  scanHtml(html).filter((token) => token.type === "stray").length;

export const CONCEPT_WORD_LIMIT = 250;
