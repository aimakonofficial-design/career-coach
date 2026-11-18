/**
 * Counts the visible words of an HTML fragment, the one definition the
 * validator uses for the 250-word limit on a screen's `concept` (SPEC section 3):
 * tags are stripped, entities decoded, and a word is a run of non-space
 * characters that contains at least one letter or digit.
 */
const BLOCK_TAGS = "p|div|br|li|ul|ol|pre|blockquote|table|tr|td|th|h[1-6]|hr|section|article";
const blockTag = new RegExp(`<\\s*/?\\s*(?:${BLOCK_TAGS})\\b[^>]*>`, "gi");
const anyTag = /<[^>]*>/g;

const namedEntities: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] !== "#") return namedEntities[body.toLowerCase()] ?? whole;
    const code =
      body[1]?.toLowerCase() === "x" ? parseInt(body.slice(2), 16) : Number(body.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** Block tags separate words; inline tags (<code>, <em>, ...) do not split one. */
export function visibleText(html: string): string {
  return decodeEntities(html.replace(blockTag, " ").replace(anyTag, ""));
}

export function countWords(html: string): number {
  return visibleText(html)
    .split(/\s+/u)
    .filter((token) => /[\p{L}\p{N}]/u.test(token)).length;
}

export const CONCEPT_WORD_LIMIT = 250;
