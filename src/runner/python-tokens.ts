/**
 * The editor's Python tokeniser (plan phase 2, section 4.3; L2c): pure, no dependency, one line
 * at a time. A line starts in one of three states: normal, inside ''' or inside """. The classes
 * are a closed list; which of them get a colour is the palette's business (globals.css).
 *
 * Known limits, kept on purpose (three states only): a single-quoted string whose line ends with
 * a backslash goes on to the next line in Python, here it ends with its line; and Python 3.12's
 * f-strings may nest the same quote (f"{d["k"]}"), here the inner quote ends the string.
 */
export type Kind =
  "comment" | "string" | "number" | "keyword" | "definition" | "decorator" | "plain";
/** 0: normal; 1: inside '''; 2: inside """. */
export type State = 0 | 1 | 2;
export type Token = { kind: Kind; text: string };

const KEYWORDS = new Set(
  `False None True and as assert async await break class continue def del elif else except
  finally for from global if import in is lambda nonlocal not or pass raise return try while
  with yield`.split(/\s+/),
);
const NAME = String.raw`[\p{L}\p{Nl}_][\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}]*`;
const name = new RegExp(NAME, "uy");
const defined = new RegExp(String.raw`(\s+)(${NAME})`, "uy");
const decorator = new RegExp(String.raw`@${NAME}(?:\.${NAME})*`, "uy");
const number =
  /0[xX][\da-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?[jJ]?/y;
const PREFIX = /^(?:[rRuUfFbBtT]|[rR][fFbBtT]|[fFbBtT][rR])$/;
const TRIPLE = ["", "'''", '"""'] as const;

/** Where the triple quote that closes a string ends, from `from` on; -1 if not on this line. */
function closing(line: string, from: number, quotes: string): number {
  for (let i = from; i < line.length; i += line[i] === "\\" ? 2 : 1)
    if (line.startsWith(quotes, i)) return i + 3;
  return -1;
}

const match = (pattern: RegExp, line: string, at: number) => {
  pattern.lastIndex = at;
  return pattern.exec(line);
};

/** A line's tokens, adjacent ones of a kind merged, and the state the next line starts in. */
export function tokenizeLine(line: string, state: State): { tokens: Token[]; state: State } {
  const tokens: Token[] = [];
  const push = (kind: Kind, text: string) => {
    const last = tokens.at(-1);
    if (last?.kind === kind) last.text += text;
    else if (text) tokens.push({ kind, text });
  };
  /** A string from `start` whose quote is at `quote`; gives where it ends. */
  const string = (start: number, quote: number): number => {
    const q = line[quote]!;
    if (line.startsWith(q.repeat(3), quote)) {
      const end = closing(line, quote + 3, q.repeat(3));
      if (end < 0) state = q === "'" ? 1 : 2;
      push("string", line.slice(start, end < 0 ? line.length : end));
      return end < 0 ? line.length : end;
    }
    let end = quote + 1;
    while (end < line.length && line[end] !== q) end += line[end] === "\\" ? 2 : 1;
    end = Math.min(end + 1, line.length);
    push("string", line.slice(start, end));
    return end;
  };

  let i = 0;
  if (state) {
    const end = closing(line, 0, TRIPLE[state]);
    push("string", line.slice(0, end < 0 ? line.length : end));
    if (end < 0) return { tokens, state };
    [i, state] = [end, 0];
  }
  while (i < line.length) {
    const char = line[i]!;
    const word = match(name, line, i)?.[0];
    if (char === "#") {
      push("comment", line.slice(i));
      break;
    } else if (char === "'" || char === '"') {
      i = string(i, i);
    } else if (word) {
      const after = line[i + word.length];
      if ((after === "'" || after === '"') && PREFIX.test(word)) {
        i = string(i, i + word.length);
        continue;
      }
      push(KEYWORDS.has(word) ? "keyword" : "plain", word);
      i += word.length;
      const named = (word === "def" || word === "class") && match(defined, line, i);
      if (named) {
        push("plain", named[1]!);
        push("definition", named[2]!);
        i += named[0].length;
      }
    } else {
      const found =
        (/[\d.]/.test(char) && match(number, line, i)?.[0]) ||
        (char === "@" && !line.slice(0, i).trim() && match(decorator, line, i)?.[0]);
      push(found ? (char === "@" ? "decorator" : "number") : "plain", found || char);
      i += (found || char).length;
    }
  }
  return { tokens, state };
}
