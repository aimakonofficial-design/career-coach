import { describe, expect, it } from "vitest";
import { tokenizeLine, type Kind, type State } from "../src/runner/python-tokens";

// The editor's Python colours (plan phase 2, section 4.3; L2c): our own tokeniser, line by
// line, with three states (normal, inside ''', inside """) and a closed list of classes.

/** A line's tokens as "kind:text" (plain as the bare text), with the state it ends in. */
function read(line: string, state: State = 0): [string[], State] {
  const { tokens, state: end } = tokenizeLine(line, state);
  return [tokens.map(({ kind, text }) => (kind === "plain" ? text : `${kind}:${text}`)), end];
}

const NORMAL = 0;
const SINGLE = 1; // inside '''
const DOUBLE = 2; // inside """

describe("tokenizeLine: the table", () => {
  const table: [string, State, string[], State][] = [
    ["", NORMAL, [], NORMAL],
    ["x = 1", NORMAL, ["x = ", "number:1"], NORMAL],
    ["def countdown(n):", NORMAL, ["keyword:def", " ", "definition:countdown", "(n):"], NORMAL],
    ["class Box(Base):", NORMAL, ["keyword:class", " ", "definition:Box", "(Base):"], NORMAL],
    ["def  spaced():", NORMAL, ["keyword:def", "  ", "definition:spaced", "():"], NORMAL],
    ["def", NORMAL, ["keyword:def"], NORMAL],
    [
      "async def go():",
      NORMAL,
      ["keyword:async", " ", "keyword:def", " ", "definition:go", "():"],
      NORMAL,
    ],
    ["    # your code here", NORMAL, ["    ", "comment:# your code here"], NORMAL],
    ["    ...", NORMAL, ["    ..."], NORMAL],
    [
      'print("a # not a comment")  # one',
      NORMAL,
      ["print(", 'string:"a # not a comment"', ")  ", "comment:# one"],
      NORMAL,
    ],
    ["s = 'it''s'", NORMAL, ["s = ", "string:'it''s'"], NORMAL],
    ['s = "a\\"b" + c', NORMAL, ["s = ", 'string:"a\\"b"', " + c"], NORMAL],
    ["s = 'a\\\\' + c", NORMAL, ["s = ", "string:'a\\\\'", " + c"], NORMAL],
    ['s = "open', NORMAL, ["s = ", 'string:"open'], NORMAL],
    ["s = 'open\\", NORMAL, ["s = ", "string:'open\\"], NORMAL],
    ['f"{x} and {y!r}"', NORMAL, ['string:f"{x} and {y!r}"'], NORMAL],
    [
      'rb"\\d" Rb"x" BR"y" u"z"',
      NORMAL,
      ['string:rb"\\d"', " ", 'string:Rb"x"', " ", 'string:BR"y"', " ", 'string:u"z"'],
      NORMAL,
    ],
    ['fx"no"', NORMAL, ["fx", 'string:"no"'], NORMAL],
    ['if"x"', NORMAL, ["keyword:if", 'string:"x"'], NORMAL],
    ['"""Docstring', NORMAL, ['string:"""Docstring'], DOUBLE],
    ["still inside ''' here", DOUBLE, ["string:still inside ''' here"], DOUBLE],
    ['end""" + x', DOUBLE, ['string:end"""', " + x"], NORMAL],
    ["'''one line''' # c", NORMAL, ["string:'''one line'''", " ", "comment:# c"], NORMAL],
    ["x = '''", NORMAL, ["x = ", "string:'''"], SINGLE],
    ['a """ b', SINGLE, ['string:a """ b'], SINGLE],
    [
      "done''' or ''' again",
      SINGLE,
      ["string:done'''", " ", "keyword:or", " ", "string:''' again"],
      SINGLE,
    ],
    ['f"""{x}', NORMAL, ['string:f"""{x}'], DOUBLE],
    ['"\\"""', NORMAL, ['string:"\\"""'], NORMAL],
    ['t"{x}" tr"y"', NORMAL, ['string:t"{x}"', " ", 'string:tr"y"'], NORMAL],
    ['    """', DOUBLE, ['string:    """'], NORMAL],
    ['""', NORMAL, ['string:""'], NORMAL],
    [
      "n = 0x1F + 0o17 + 0b101 + 1_000 + 3.14 + 1e-5 + .5 + 2j + 7.",
      NORMAL,
      [
        "n = ",
        "number:0x1F",
        " + ",
        "number:0o17",
        " + ",
        "number:0b101",
        " + ",
        "number:1_000",
        " + ",
        "number:3.14",
        " + ",
        "number:1e-5",
        " + ",
        "number:.5",
        " + ",
        "number:2j",
        " + ",
        "number:7.",
      ],
      NORMAL,
    ],
    ["x1 = y2", NORMAL, ["x1 = y2"], NORMAL],
    ["a.b", NORMAL, ["a.b"], NORMAL],
    [
      "if a and not b or c is None: return True",
      NORMAL,
      [
        "keyword:if",
        " a ",
        "keyword:and",
        " ",
        "keyword:not",
        " b ",
        "keyword:or",
        " c ",
        "keyword:is",
        " ",
        "keyword:None",
        ": ",
        "keyword:return",
        " ",
        "keyword:True",
      ],
      NORMAL,
    ],
    ["format(ifx, None_, self.class_)", NORMAL, ["format(ifx, None_, self.class_)"], NORMAL],
    ["match = case = type = 1", NORMAL, ["match = case = type = ", "number:1"], NORMAL],
    ["print(len(range(3)))", NORMAL, ["print(len(range(", "number:3", ")))"], NORMAL],
    ["@decorator", NORMAL, ["decorator:@decorator"], NORMAL],
    [
      "    @app.route('/')",
      NORMAL,
      ["    ", "decorator:@app.route", "(", "string:'/'", ")"],
      NORMAL,
    ],
    ["c = a @ b", NORMAL, ["c = a @ b"], NORMAL],
    [
      "имя = 'да'  # комментарий",
      NORMAL,
      ["имя = ", "string:'да'", "  ", "comment:# комментарий"],
      NORMAL,
    ],
    ["\tif x:", NORMAL, ["\t", "keyword:if", " x:"], NORMAL],
    ["lambda: (yield)", NORMAL, ["keyword:lambda", ": (", "keyword:yield", ")"], NORMAL],
    ["# only a comment '''", NORMAL, ["comment:# only a comment '''"], NORMAL],
    ["x = 1 # '''", NORMAL, ["x = ", "number:1", " ", "comment:# '''"], NORMAL],
    // A backslash inside a triple-quoted string takes the next character with it.
    ["\\'''", SINGLE, ["string:\\'''"], SINGLE],
    ["a\\''' b", SINGLE, ["string:a\\''' b"], SINGLE],
    ['"""a\\""" b"""', NORMAL, ['string:"""a\\""" b"""'], NORMAL],
    // Upper-case prefixes, and two letters that are not a prefix.
    [
      `R'a' F"b" B'c' Rb'd'`,
      NORMAL,
      ["string:R'a'", " ", 'string:F"b"', " ", "string:B'c'", " ", "string:Rb'd'"],
      NORMAL,
    ],
    ["ub'' ff'' ur''", NORMAL, ["ub", "string:''", " ff", "string:''", " ur", "string:''"], NORMAL],
    // A decorator only at the start of a line.
    ["a @b", NORMAL, ["a @b"], NORMAL],
    // Non-ASCII names.
    ["def naïve():", NORMAL, ["keyword:def", " ", "definition:naïve", "():"], NORMAL],
    ["ifé = 1", NORMAL, ["ifé = ", "number:1"], NORMAL],
  ];

  it.each(table)("%j (state %i)", (line, state, tokens, end) => {
    expect(read(line, state)).toEqual([tokens, end]);
    const joined = tokenizeLine(line, state)
      .tokens.map((token) => token.text)
      .join("");
    expect(joined).toBe(line);
  });

  it("every keyword of Python 3 is a keyword, and nothing else is", () => {
    const keywords = `False None True and as assert async await break class continue def del
      elif else except finally for from global if import in is lambda nonlocal not or pass raise
      return try while with yield`.split(/\s+/);
    for (const word of keywords) expect(read(word)[0][0], word).toBe(`keyword:${word}`);
    for (const word of ["print", "self", "match", "case", "type", "_", "Def", "TRUE", "none"])
      expect(read(word)[0], word).toEqual([word]);
  });
});

describe("tokenizeLine: what holds for every line", () => {
  const lines = [
    ...`def f(a, b='x', *c, **d) -> "int":
    """Doc's "string" here
    '''still''' """ + 1
x = f'{a}' r'\\' b"\\"" 0xFFj 1__0 ..5 @ @d
    @d.e(1) # c 'x' """
\t\t'unclosed \\
"#" # "#"
кириллица = ﬁ + é + 中文 + 🙂
`.split("\n"),
    "",
    "'''",
    '"""',
    "\\",
    "#",
    "@",
    "0",
    "'",
  ];
  const states: State[] = [0, 1, 2];

  it("the tokens put back together are the line, none is empty, and no two of a kind are adjacent", () => {
    for (const state of states)
      for (const line of lines) {
        const { tokens } = tokenizeLine(line, state);
        expect(tokens.map((token) => token.text).join(""), line).toBe(line);
        for (const [i, token] of tokens.entries()) {
          expect(token.text, line).not.toBe("");
          if (i > 0) expect(token.kind, line).not.toBe(tokens[i - 1]!.kind);
        }
      }
  });

  it("only the classes of the closed list appear", () => {
    const closed: Kind[] = [
      "comment",
      "string",
      "number",
      "keyword",
      "definition",
      "decorator",
      "plain",
    ];
    for (const state of states)
      for (const line of lines)
        for (const { kind } of tokenizeLine(line, state).tokens) expect(closed).toContain(kind);
  });

  it("a long line is tokenised in linear time", () => {
    const line = "x = 'a' + 1 # ".repeat(1) + "y".repeat(49_000);
    const start = performance.now();
    tokenizeLine(line, 0);
    tokenizeLine("a".repeat(50_000), 2);
    tokenizeLine("'".repeat(50_000), 0);
    expect(performance.now() - start).toBeLessThan(500);
  });
});
