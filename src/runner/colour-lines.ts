import { tokenizeLine, type State, type Token } from "./python-tokens";

/**
 * The work of the editor's colour layer (plan phase 2, section 4.3; L2c), apart from the page:
 * one element per line; an edit repaints from the first changed line and stops at the first
 * unchanged line whose incoming state is unchanged; at most LINES_PER_STEP lines a step.
 */
export const LINES_PER_STEP = 200;
/** Above either, the layer switches itself off. */
export const MAX_LINES = 2_000;
export const MAX_CHARS = 50_000;

/** How a line's element is made, put in place (after `after`, or instead of `old`) and removed. */
export type Paint<E> = {
  make: (tokens: Token[]) => E;
  put: (el: E, after: E | undefined, old: E | undefined) => void;
  drop: (el: E) => void;
};

// `check`: to be compared with the line above even where a repaint stops (new, after a
// splice, or where a step ran out of lines).
type Line<E> = { text: string; in?: State; out: State; el?: E; check: boolean };

export function colourLines<E>(paint: Paint<E>) {
  let lines: Line<E>[] = [];
  // Every line above this one is painted with its current incoming state.
  let from = Infinity;

  function clear() {
    for (const line of lines) if (line.el) paint.drop(line.el);
    lines = [];
    from = Infinity;
  }

  return {
    clear,
    /** Takes the editor's text; false, with every line gone, when it is over the limits. */
    set(text: string): boolean {
      const next = text.split("\n");
      if (text.length > MAX_CHARS || next.length > MAX_LINES) {
        clear();
        return false;
      }
      const most = Math.min(next.length, lines.length);
      let start = 0;
      while (start < most && lines[start]!.text === next[start]) start += 1;
      let tail = 0;
      while (tail < most - start && lines.at(-1 - tail)!.text === next.at(-1 - tail)) tail += 1;
      const fresh = next.slice(start, next.length - tail);
      const added = fresh.map((text) => ({ text, out: 0 as State, check: true }));
      for (const old of lines.splice(start, lines.length - tail - start, ...added))
        if (old.el) paint.drop(old.el);
      const after = lines[start + fresh.length];
      if (after) after.check = true;
      from = Math.min(from, start);
      return true;
    },
    /** Paints up to `budget` lines; true when every line is painted. */
    step(budget = LINES_PER_STEP): boolean {
      let painted = 0;
      for (let i = from; i < lines.length; i += 1) {
        const line = lines[i]!;
        const incoming = i === 0 ? 0 : lines[i - 1]!.out;
        if (line.el && line.in === incoming) {
          // Unchanged from here on, but for the lines still to be checked.
          line.check = false;
          let later = i + 1;
          while (later < lines.length && !lines[later]!.check) later += 1;
          i = later - 1;
          continue;
        }
        if (painted === budget) {
          from = i;
          line.check = true;
          return false;
        }
        const { tokens, state } = tokenizeLine(line.text, incoming);
        const el = paint.make(tokens);
        paint.put(el, lines[i - 1]?.el, line.el);
        Object.assign(line, { in: incoming, out: state, el, check: false });
        painted += 1;
      }
      from = Infinity;
      return true;
    },
  };
}
