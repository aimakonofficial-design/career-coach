/** One indentation step in a lesson's code: four spaces (plan phase 2, section 4.3). */
export const INDENT = "    ";

/** Replace `from` to `to` with `insert`, then put the caret at `caret` in the new text. */
export type Edit = { from: number; to: number; insert: string; caret: number };

/**
 * Tab and Enter in the textarea (plan 4.3): Tab inserts four spaces or indents the selected
 * lines; Enter keeps the indentation, plus four spaces after a colon. Null for other keys.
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

/** A key that belongs to an input method: while composing, or Safari's committing Enter (229). */
export const composing = (key: { isComposing: boolean; keyCode: number }) =>
  key.isComposing || key.keyCode === 229;

/** What an edit needs of the textarea. */
export type EditBox = {
  value: string;
  setSelectionRange: (from: number, to: number) => void;
  setRangeText: (text: string) => void;
};

/**
 * Makes an edit in the textarea. `insertText` keeps the browser's undo and tells the page
 * through the input event; where it is refused, the text is set and the change told by hand.
 */
export function applyEdit(
  box: EditBox,
  edit: Edit,
  insertText: (text: string) => boolean,
  changed: (value: string) => void,
) {
  box.setSelectionRange(edit.from, edit.to);
  if (!insertText(edit.insert)) {
    box.setRangeText(edit.insert);
    changed(box.value);
  }
  box.setSelectionRange(edit.caret, edit.caret);
}
