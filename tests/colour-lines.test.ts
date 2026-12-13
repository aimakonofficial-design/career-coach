import { describe, expect, it } from "vitest";
import {
  colourLines,
  LINES_PER_STEP,
  MAX_CHARS,
  MAX_LINES,
  type Paint,
} from "../src/runner/colour-lines";
import { tokenizeLine, type State, type Token } from "../src/runner/python-tokens";

// The editor's colour layer, its work (plan phase 2, section 4.3; L2c): one element per line;
// an edit repaints from the first changed line and stops at the first unchanged line whose
// incoming state is unchanged; at most 200 lines a step; off above 2,000 lines or 50,000
// characters. The elements here are stand-ins kept in an array, in the layer's order.

type El = { tokens: Token[] };

function layer() {
  const shown: El[] = [];
  let made = 0;
  const paint: Paint<El> = {
    make: (tokens) => {
      made += 1;
      return { tokens };
    },
    put: (el, after, old) => {
      if (old) shown.splice(shown.indexOf(old), 1, el);
      else shown.splice(after ? shown.indexOf(after) + 1 : 0, 0, el);
    },
    drop: (el) => void shown.splice(shown.indexOf(el), 1),
  };
  const lines = colourLines(paint);
  return {
    lines,
    shown,
    /** How many lines were painted since the last call. */
    made: () => {
      const count = made;
      made = 0;
      return count;
    },
    /** Every step until all is painted; how many steps it took. */
    finish: () => {
      let steps = 1;
      while (!lines.step()) steps += 1;
      return steps;
    },
  };
}

/** The text's lines tokenised from the top, as a full repaint would. */
function expected(text: string): Token[][] {
  let state: State = 0;
  return text.split("\n").map((line) => {
    const result = tokenizeLine(line, state);
    state = result.state;
    return result.tokens;
  });
}

const text = (shown: El[]) =>
  shown.map(({ tokens }) => tokens.map((token) => token.text).join("")).join("\n");

describe("colourLines", () => {
  it("paints every line once, in order", () => {
    const { lines, shown, made } = layer();
    expect(lines.set("def f():\n    return 1\n")).toBe(true);
    expect(lines.step()).toBe(true);
    expect(made()).toBe(3);
    expect(shown.map((el) => el.tokens)).toEqual(expected("def f():\n    return 1\n"));
  });

  it("an ordinary keystroke, a character, Enter or Backspace, repaints at most two lines", () => {
    const { lines, made, finish } = layer();
    const code =
      "def f(n):\n    total = 0  # sum\n    for i in range(n):\n        total += i\n    return total";
    const text = "x = 1\ny = 2";
    lines.set(text);
    finish();
    made();
    // Typed key by key in the middle of the text, then taken back key by key.
    const at = text.indexOf("\n");
    let typed = "";
    for (const char of code) {
      typed += char;
      lines.set(text.slice(0, at) + typed + text.slice(at));
      finish();
      expect(made(), JSON.stringify(typed)).toBeLessThanOrEqual(2);
    }
    while (typed) {
      typed = typed.slice(0, -1);
      lines.set(text.slice(0, at) + typed + text.slice(at));
      finish();
      expect(made(), JSON.stringify(typed)).toBeLessThanOrEqual(2);
    }
  });

  it("an edit inside one line repaints that line only", () => {
    const { lines, shown, made } = layer();
    const before = Array.from({ length: 10 }, (_, i) => `x${i} = ${i}`).join("\n");
    lines.set(before);
    lines.step();
    made();
    const kept = shown[6];
    lines.set(before.replace("x5 = 5", "x5 = '5'"));
    expect(lines.step()).toBe(true);
    expect(made()).toBe(1);
    expect(shown[6]).toBe(kept);
    expect(text(shown)).toBe(before.replace("x5 = 5", "x5 = '5'"));
  });

  it("a line inserted or removed in the middle is painted alone, and the order holds", () => {
    const { lines, shown, made } = layer();
    lines.set("a\nb\nc");
    lines.step();
    made();
    lines.set("a\nnew\nb\nc");
    lines.step();
    expect(made()).toBe(1);
    expect(text(shown)).toBe("a\nnew\nb\nc");
    lines.set("a\nc");
    lines.step();
    expect(made()).toBe(0);
    expect(text(shown)).toBe("a\nc");
    lines.set("");
    lines.step();
    expect(text(shown)).toBe("");
    expect(shown).toHaveLength(1);
  });

  it("a triple quote opened repaints the lines after it until the state comes back", () => {
    const { lines, shown, made } = layer();
    lines.set("a\nb\nc\nd\ne");
    lines.step();
    made();
    lines.set('"""a\nb\nc\nd\ne');
    lines.step();
    expect(made()).toBe(5);
    lines.set('"""a\nb\n"""\nd\ne');
    lines.step();
    // Line 3 changed; d and e start normal again, as they did before the quote was opened.
    expect(made()).toBe(3);
    lines.set('"""a\nb\nc"""\nd\ne');
    lines.step();
    // Only line 3 changed, and the state after it is the same as before.
    expect(made()).toBe(1);
    expect(shown.map((el) => el.tokens)).toEqual(expected('"""a\nb\nc"""\nd\ne'));
  });

  it(`paints at most ${LINES_PER_STEP} lines a step, and the next step goes on`, () => {
    const { lines, shown, made } = layer();
    const long = Array.from({ length: 450 }, (_, i) => `n = ${i}`).join("\n");
    lines.set(long);
    expect(lines.step()).toBe(false);
    expect(made()).toBe(200);
    expect(shown).toHaveLength(200);
    expect(lines.step()).toBe(false);
    expect(made()).toBe(200);
    expect(lines.step()).toBe(true);
    expect(made()).toBe(50);
    expect(text(shown)).toBe(long);
  });

  it("lines not yet painted are not lost when an edit above them comes first", () => {
    const { lines, shown, made } = layer();
    const long = Array.from({ length: 450 }, (_, i) => `n = ${i}`).join("\n");
    lines.set(long);
    lines.step();
    made();
    const edited = long.replace("n = 5\n", "n = 'five'\n");
    lines.set(edited);
    expect(lines.step()).toBe(false);
    expect(made()).toBe(200);
    expect(lines.step()).toBe(true);
    expect(made()).toBe(51);
    expect(shown.map((el) => el.tokens)).toEqual(expected(edited));
  });

  it("a quote's repaint cut short by the budget goes on after an edit above it, and after one below", () => {
    const plain = Array.from({ length: 1_000 }, (_, i) => `n = ${i}`);
    for (const later of [
      (lines: string[]) => lines.with(5, "n = 'five'"),
      (lines: string[]) => [...lines.slice(0, 500), ...lines.slice(600)],
      (lines: string[]) => lines.with(700, 'x = """'),
    ]) {
      const { lines, shown, finish } = layer();
      lines.set(plain.join("\n"));
      finish();
      const opened = plain.with(0, '"""');
      lines.set(opened.join("\n"));
      expect(lines.step()).toBe(false);
      const edited = later(opened).join("\n");
      lines.set(edited);
      finish();
      expect(shown.map((el) => el.tokens)).toEqual(expected(edited));
    }
  });

  it("a removal joins two lines whose states differ: the line after it is checked", () => {
    const { lines, shown, made, finish } = layer();
    const before = Array.from({ length: 300 }, (_, i) => `n = ${i}`).with(100, '"""');
    lines.set(before.join("\n"));
    finish();
    made();
    // The quote at line 100 is removed with the line after it: the rest is code again.
    lines.set("x = 1\n" + before.slice(1, 3).join("\n") + "\n" + before.slice(102).join("\n"));
    finish();
    expect(shown.map((el) => el.tokens)).toEqual(
      expected("x = 1\n" + before.slice(1, 3).join("\n") + "\n" + before.slice(102).join("\n")),
    );
  });

  it(`switches itself off above ${MAX_LINES} lines or ${MAX_CHARS} characters, and on again below`, () => {
    const { lines, shown, finish } = layer();
    const most = "x\n".repeat(MAX_LINES - 1) + "x";
    expect(lines.set(most)).toBe(true);
    finish();
    expect(shown).toHaveLength(MAX_LINES);
    expect(lines.set(most + "\n")).toBe(false);
    expect(shown).toHaveLength(0);
    expect(lines.step()).toBe(true);
    expect(lines.set("y".repeat(MAX_CHARS))).toBe(true);
    finish();
    expect(lines.set("y".repeat(MAX_CHARS + 1))).toBe(false);
    expect(shown).toHaveLength(0);
    expect(lines.set("def f(): pass")).toBe(true);
    finish();
    expect(shown.map((el) => el.tokens)).toEqual(expected("def f(): pass"));
  });

  it("clear takes every line away", () => {
    const { lines, shown } = layer();
    lines.set("a\nb");
    lines.step();
    lines.clear();
    expect(shown).toHaveLength(0);
    lines.set("a\nb");
    lines.step();
    expect(text(shown)).toBe("a\nb");
  });

  it("after any series of edits, the lines shown are the text tokenised from the top", () => {
    const pieces = [
      '"""',
      "'''",
      "x = 1",
      "# c",
      "def f():",
      "    'a'",
      "",
      "@d",
      "b'\\''",
      "…",
      "x = 1",
    ];
    for (const first of [7, 1_234, 99_991]) {
      // A fixed pseudo-random series, so that a failure can be replayed; drawn from the high
      // bits, as the low bits of this generator repeat with a short period.
      let seed = first;
      const random = (n: number) => {
        seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
        return Math.floor(seed / 65_536) % n;
      };
      const { lines, shown, finish } = layer();
      let current: string[] = ["start"];
      for (let round = 0; round < 400; round += 1) {
        const at = random(current.length + 1);
        const action = random(5);
        const added = Array.from({ length: 1 + random(round % 40 === 0 ? 400 : 4) }, () =>
          Array.from({ length: 1 + random(3) }, () => pieces[random(pieces.length)]).join(" "),
        );
        if (action === 0) current.splice(at, 0, ...added);
        else if (action === 1 && current.length > 1) current.splice(at, 1 + random(3));
        else if (action === 2) current.splice(at, 1, ...added.slice(0, 1));
        else if (action === 3 && at > 0)
          current.splice(at - 1, 2, current.slice(at - 1, at + 1).join(""));
        else current[Math.min(at, current.length - 1)]! += pieces[random(pieces.length)]!;
        if (current.length === 0) current = [""];
        if (current.length > 1_500) current.splice(random(500), 700);
        expect(lines.set(current.join("\n"))).toBe(true);
        // Often the next edit comes while work is pending, cut short at one of several budgets.
        if (random(2) === 0) lines.step([1, 7, 50, 200][random(4)]);
        else {
          finish();
          expect(
            shown.map((el) => el.tokens),
            `seed ${first}, round ${round}`,
          ).toEqual(expected(current.join("\n")));
        }
      }
      finish();
      expect(shown.map((el) => el.tokens)).toEqual(expected(current.join("\n")));
    }
  });

  it("one of two identical lines removed leaves one line", () => {
    for (const [before, after] of [
      ["a\na", "a"],
      ["a\na\na", "a\na"],
      ["x\na\na\ny", "x\na\ny"],
    ] as const) {
      const { lines, shown, finish } = layer();
      lines.set(before);
      finish();
      lines.set(after);
      finish();
      expect(
        shown.map((el) => el.tokens),
        after,
      ).toEqual(expected(after));
    }
  });

  /** 600 lines, a string from 300 to 400, painted; then lines 0 and 1 edited, cut short after 0. */
  function cutShort() {
    const parts = layer();
    const text = Array.from({ length: 600 }, (_, i) => `n = ${i}`)
      .with(300, '"""')
      .with(400, '"""');
    parts.lines.set(text.join("\n"));
    parts.finish();
    const edited = text.with(0, "n = 00").with(1, "n = 11");
    parts.lines.set(edited.join("\n"));
    expect(parts.lines.step(1)).toBe(false);
    return { ...parts, edited };
  }

  it("a removal below work cut short, joining lines whose states differ, is checked", () => {
    const { lines, shown, finish, edited } = cutShort();
    // The opening quote goes: line 301 was inside the string and now follows code.
    const after = [...edited.slice(0, 300), ...edited.slice(301)].join("\n");
    lines.set(after);
    finish();
    expect(shown.map((el) => el.tokens)).toEqual(expected(after));
  });

  it("fresh lines added below work cut short are painted", () => {
    const { lines, shown, finish, edited } = cutShort();
    const after = [...edited.slice(0, 500), "def g():", "    return 'g'", ...edited.slice(500)];
    lines.set(after.join("\n"));
    finish();
    expect(shown.map((el) => el.tokens)).toEqual(expected(after.join("\n")));
  });
});
