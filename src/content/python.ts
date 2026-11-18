/**
 * Removes `#` comments from Python source so that two snippets that differ
 * only in comments (which translators may translate, add or remove) compare
 * equal. Outside string literals it also drops the spaces before a removed
 * comment, trailing spaces, and lines left empty. Inside string literals
 * nothing is changed: a `#`, a blank line or trailing spaces there are data.
 *
 * Known limit: Python 3.12 allows the same quote character inside an f-string
 * replacement field (f"{d["k"]}"). This scanner ends the string at the inner
 * quote, so a `#` after it on that line may be read wrongly. Use the other
 * quote type inside f-strings in content.
 */
export function stripPythonComments(code: string): string {
  const source = code.replace(/\r\n?/g, "\n");
  const lines: string[] = [];
  let line = "";
  let quote: string | null = null; // delimiter of the string we are inside: ' " ''' """
  let startedInString = false;

  const endLine = () => {
    if (quote !== null) {
      lines.push(line); // the line break is inside a string: keep the line as written
    } else {
      const trimmed = line.replace(/[ \t\f]+$/, "");
      if (trimmed !== "" || startedInString) lines.push(trimmed);
    }
    line = "";
    startedInString = quote !== null;
  };

  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (quote !== null) {
      if (ch === "\\" && i + 1 < source.length) {
        line += ch;
        if (source[i + 1] === "\n")
          endLine(); // escaped line break: the string continues
        else line += source[i + 1]!;
        i += 2;
      } else if (source.startsWith(quote, i)) {
        line += quote;
        i += quote.length;
        quote = null;
      } else if (ch === "\n") {
        if (quote.length === 1) quote = null; // an unterminated one-line string ends here
        endLine();
        i += 1;
      } else {
        line += ch;
        i += 1;
      }
    } else if (ch === '"' || ch === "'") {
      quote = source.startsWith(ch.repeat(3), i) ? ch.repeat(3) : ch;
      line += quote;
      i += quote.length;
    } else if (ch === "#") {
      while (i < source.length && source[i] !== "\n") i += 1;
    } else if (ch === "\n") {
      endLine();
      i += 1;
    } else {
      line += ch;
      i += 1;
    }
  }
  quote = null; // end of input closes any open string for the last line's trimming
  endLine();
  return lines.join("\n");
}

export const sameCodeIgnoringComments = (a: string, b: string): boolean =>
  stripPythonComments(a) === stripPythonComments(b);
