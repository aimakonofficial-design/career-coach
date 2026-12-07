/** One indentation step in a lesson's code: four spaces (plan phase 2, section 4.3). */
export const INDENT = "    ";

/** Replace `from` to `to` with `insert`, then put the caret at `caret` in the new text. */
export type Edit = { from: number; to: number; insert: string; caret: number };

/**
 * What Tab and Enter do in the plain editor, the textarea shown before CodeMirror arrives and
 * kept when its chunk fails (section 4.3): Tab inserts four spaces, or indents every line a
 * selection touches; Enter keeps the line's indentation and adds four spaces when the text
 * before the caret ends with a colon. Null for every other key, which the browser handles.
 * `start` and `end` are the textarea's selection; positions are UTF-16 offsets, as there.
 */
export function keyEdit(text: string, start: number, end: number, key: string): Edit | null {
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  if (key === "Tab") {
    if (start === end) return { from: start, to: end, insert: INDENT, caret: start + 4 };
    // A selection that ends at the start of a line does not reach into that line.
    const to = text[end - 1] === "\n" ? end - 1 : end;
    const insert = text.slice(lineStart, to).replace(/^/gm, INDENT) + text.slice(to, end);
    return { from: lineStart, to: end, insert, caret: lineStart + insert.length };
  }
  if (key === "Enter") {
    const before = text.slice(lineStart, start);
    const indent = /^[ \t]*/.exec(before)![0] + (before.trimEnd().endsWith(":") ? INDENT : "");
    const insert = "\n" + indent;
    return { from: start, to: end, insert, caret: start + insert.length };
  }
  return null;
}
