import { describe, expect, it, vi } from "vitest";
import { applyEdit, composing, INDENT, keyEdit, type Edit } from "../src/runner/editor-keys";

// The lesson editor's Tab and Enter (plan phase 2, section 4.3; L2a): the textarea is the
// editor. Tab inserts four spaces; Enter keeps the line's indentation and adds four spaces
// after a colon.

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

describe("composing: keys that belong to an input method", () => {
  it("while composing, or with the IME's key code 229 (Safari's committing Enter), the key is the IME's", () => {
    expect(composing({ isComposing: true, keyCode: 13 })).toBe(true);
    expect(composing({ isComposing: false, keyCode: 229 })).toBe(true);
  });

  it("otherwise the key is the editor's", () => {
    expect(composing({ isComposing: false, keyCode: 13 })).toBe(false);
    expect(composing({ isComposing: false, keyCode: 9 })).toBe(false);
  });
});

describe("applyEdit: an edit made in the textarea", () => {
  /** A textarea's value and selection, as far as an edit uses them. */
  function fakeBox(value: string, start: number, end: number) {
    const box = {
      value,
      selectionStart: start,
      selectionEnd: end,
      selectionDirection: "forward" as "forward" | "backward" | "none",
      setSelectionRange: (
        from: number,
        to: number,
        direction?: "forward" | "backward" | "none",
      ) => {
        box.selectionStart = from;
        box.selectionEnd = to;
        box.selectionDirection = direction ?? "forward";
      },
    };
    return box;
  }
  const edit: Edit = { from: 1, to: 2, insert: "    ", caret: 5 };

  it("through insertText, which keeps the browser's undo and tells the page by the input event: applied, the caret after it", () => {
    const box = fakeBox("abc", 2, 2);
    const insertText = vi.fn(() => true);
    expect(applyEdit(box, edit, insertText)).toBe(true);
    expect(insertText).toHaveBeenCalledWith("    ");
    expect([box.selectionStart, box.selectionEnd]).toEqual([5, 5]);
  });

  it("where insertText is refused, no edit at all: the text and the selection stay as they were, so the key does what the browser does", () => {
    const box = fakeBox("abc", 2, 3);
    box.selectionDirection = "backward";
    expect(applyEdit(box, edit, () => false)).toBe(false);
    expect(box.value).toBe("abc");
    expect([box.selectionStart, box.selectionEnd, box.selectionDirection]).toEqual([
      2,
      3,
      "backward",
    ]);
  });
});
