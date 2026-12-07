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

type Direction = "forward" | "backward" | "none";
/** What an edit needs of the textarea. */
export type EditBox = {
  selectionStart: number;
  selectionEnd: number;
  selectionDirection: Direction | null;
  setSelectionRange: (from: number, to: number, direction?: Direction) => void;
};

/**
 * Makes an edit through `insertText`, which keeps the browser's undo and tells the page by
 * the input event. Where it is refused, nothing is changed and false is returned: the key then
 * does what the browser does, so what is shown is always what the page holds and saves.
 */
export function applyEdit(box: EditBox, edit: Edit, insertText: (text: string) => boolean) {
  const { selectionStart, selectionEnd, selectionDirection } = box;
  box.setSelectionRange(edit.from, edit.to);
  if (!insertText(edit.insert)) {
    box.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? "none");
    return false;
  }
  box.setSelectionRange(edit.caret, edit.caret);
  return true;
}
