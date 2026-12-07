import { describe, expect, it } from "vitest";
import { INDENT, keyEdit, type Edit } from "../src/runner/editor-keys";

// The plain editor's Tab and Enter (plan phase 2, section 4.3): the textarea the page shows
// before CodeMirror arrives, and keeps when its chunk fails. Tab inserts four spaces; Enter
// keeps the line's indentation and adds four spaces after a colon.

/** Applies an edit and gives the text with the caret as "|". */
function apply(text: string, edit: Edit | null): string | null {
  if (!edit) return null;
  const after = text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
  return after.slice(0, edit.caret) + "|" + after.slice(edit.caret);
}

/** keyEdit on a text where "|" is the caret, or "[" and "]" bound a selection. */
function press(marked: string, key: string) {
  const start = marked.search(/[|[]/);
  const text = marked.replace(/[|[\]]/g, "");
  const end = marked.includes("[") ? marked.indexOf("]") - 1 : start;
  return apply(text, keyEdit(text, start, end, key));
}

describe("keyEdit: Tab", () => {
  it("the indent is four spaces", () => {
    expect(INDENT).toBe("    ");
  });

  it("inserts four spaces at the caret", () => {
    expect(press("|x = 1", "Tab")).toBe("    |x = 1");
    expect(press("x =| 1", "Tab")).toBe("x =    | 1");
  });

  it("indents every line a selection touches, and selects nothing after", () => {
    expect(press("a\n[b\nc]\nd", "Tab")).toBe("a\n    b\n    c|\nd");
    expect(press("a[b]c", "Tab")).toBe("    ab|c");
  });

  it("does not indent the line after a selection that ends at its start", () => {
    expect(press("[a\n]b", "Tab")).toBe("    a\n|b");
  });
});

describe("keyEdit: Enter", () => {
  it("keeps the line's indentation", () => {
    expect(press("    x = 1|", "Enter")).toBe("    x = 1\n    |");
    expect(press("x = 1|", "Enter")).toBe("x = 1\n|");
  });

  it("adds four spaces after a colon, also with spaces after it", () => {
    expect(press("for i in range(3):|", "Enter")).toBe("for i in range(3):\n    |");
    expect(press("    if n > 0:  |", "Enter")).toBe("    if n > 0:  \n        |");
  });

  it("looks only at the text before the caret", () => {
    expect(press("def f():| pass", "Enter")).toBe("def f():\n    | pass");
    expect(press("    a|b:", "Enter")).toBe("    a\n    |b:");
  });

  it("keeps a tab as it is", () => {
    expect(press("\tx|", "Enter")).toBe("\tx\n\t|");
  });

  it("replaces a selection", () => {
    expect(press("  a[bc]d", "Enter")).toBe("  a\n  |d");
  });

  it("on an empty text, a new line", () => {
    expect(press("|", "Enter")).toBe("\n|");
  });
});

describe("keyEdit: other keys", () => {
  it("leaves every other key to the browser", () => {
    expect(press("x|", "a")).toBeNull();
    expect(press("x|", "Escape")).toBeNull();
    expect(press("x|", "Backspace")).toBeNull();
  });
});
