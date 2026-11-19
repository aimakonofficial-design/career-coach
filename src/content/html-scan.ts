/**
 * A small HTML tokenizer for content fragments. It reads tags the way a
 * browser does where that matters for checking content: quoted and unquoted
 * attribute values, `>` inside a quoted value, comments, and a `<` that does
 * not start a tag (which browsers show as text). It builds no tree.
 */
export type HtmlToken =
  | { type: "text"; text: string }
  /** A "<" that starts no tag: a browser shows it as text. In screens it must be written &lt;. */
  | { type: "stray" }
  | { type: "comment"; closed: boolean }
  | { type: "tag"; name: string; closing: boolean; attributes: Map<string, string> };

const tagStart = /^<\/?[a-zA-Z]/;

export function scanHtml(html: string): HtmlToken[] {
  const tokens: HtmlToken[] = [];
  let text = "";
  const flush = () => {
    if (text !== "") tokens.push({ type: "text", text });
    text = "";
  };

  let i = 0;
  while (i < html.length) {
    if (html[i] !== "<") {
      text += html[i];
      i += 1;
    } else if (html.startsWith("<!--", i)) {
      flush();
      const end = html.indexOf("-->", i + 4);
      i = end === -1 ? html.length : end + 3;
      tokens.push({ type: "comment", closed: end !== -1 });
    } else if (tagStart.test(html.slice(i, i + 3))) {
      flush();
      const tag = readTag(html, i);
      tokens.push(tag.token);
      i = tag.end;
    } else {
      flush(); // a stray "<", as in "a < b"
      tokens.push({ type: "stray" });
      i += 1;
    }
  }
  flush();
  return tokens;
}

/**
 * Reads one tag the way the HTML standard does, so that nothing a browser
 * would act on is skipped here: the tag name runs to the next space, "/" or
 * ">" (so "<p=" is an element named "p="), and an "=" where an attribute name
 * should start begins an attribute whose name starts with "=". Whitespace
 * inside a tag is HTML's (tab, line feed, form feed, carriage return, space)
 * and nothing else: a no-break space or another Unicode space is an ordinary
 * character there, as it is to a browser.
 */
function readTag(html: string, start: number): { token: HtmlToken; end: number } {
  let i = start + 1;
  const closing = html[i] === "/";
  if (closing) i += 1;
  const nameStart = i;
  while (i < html.length && !/[\t\n\f\r />]/.test(html[i]!)) i += 1;
  const name = html.slice(nameStart, i).toLowerCase();
  const attributes = new Map<string, string>();

  while (i < html.length && html[i] !== ">") {
    if (/[\t\n\f\r /]/.test(html[i]!)) {
      i += 1;
      continue;
    }
    const attrStart = i;
    if (html[i] === "=") i += 1; // a leading "=" is part of the name
    while (i < html.length && !/[\t\n\f\r =>/]/.test(html[i]!)) i += 1;
    const attr = html.slice(attrStart, i).toLowerCase();
    while (i < html.length && /[\t\n\f\r ]/.test(html[i]!)) i += 1;
    let value = "";
    if (html[i] === "=") {
      i += 1;
      while (i < html.length && /[\t\n\f\r ]/.test(html[i]!)) i += 1;
      const quote = html[i];
      if (quote === '"' || quote === "'") {
        const end = html.indexOf(quote, i + 1);
        value = html.slice(i + 1, end === -1 ? html.length : end);
        i = end === -1 ? html.length : end + 1;
      } else {
        const valueStart = i;
        while (i < html.length && !/[\t\n\f\r >]/.test(html[i]!)) i += 1;
        value = html.slice(valueStart, i);
      }
    }
    // As in browsers, the first occurrence of an attribute wins. The name is never
    // empty here: every pass consumes at least one character into it.
    if (!attributes.has(attr)) attributes.set(attr, value);
  }
  return { token: { type: "tag", name, closing, attributes }, end: Math.min(i + 1, html.length) };
}
