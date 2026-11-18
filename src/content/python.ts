/**
 * Removes `#` comments from Python source without touching `#` inside string
 * literals, then drops trailing spaces and blank lines. Two snippets that
 * differ only in comments (which translators may translate) compare equal.
 */
export function stripPythonComments(code: string): string {
  let out = "";
  let quote: string | null = null; // the delimiter of the string we are inside: ' " ''' """
  let i = 0;
  while (i < code.length) {
    const ch = code[i]!;
    if (quote) {
      if (ch === "\\" && i + 1 < code.length) {
        out += ch + code[i + 1]!;
        i += 2;
      } else if (code.startsWith(quote, i)) {
        out += quote;
        i += quote.length;
        quote = null;
      } else if (ch === "\n" && quote.length === 1) {
        // An unterminated one-line string ends at the line break.
        out += ch;
        i += 1;
        quote = null;
      } else {
        out += ch;
        i += 1;
      }
    } else if (ch === '"' || ch === "'") {
      quote = code.startsWith(ch.repeat(3), i) ? ch.repeat(3) : ch;
      out += quote;
      i += quote.length;
    } else if (ch === "#") {
      while (i < code.length && code[i] !== "\n") i += 1;
    } else {
      out += ch;
      i += 1;
    }
  }
  return out
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line !== "")
    .join("\n");
}

export const sameCodeIgnoringComments = (a: string, b: string): boolean =>
  stripPythonComments(a) === stripPythonComments(b);
