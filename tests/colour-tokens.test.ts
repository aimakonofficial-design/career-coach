import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Every colour is a token (decision 0011 Q22; plan for Phase 2, sections 8 and 9): no file
// under src/app or src/components holds a colour of its own, except src/app/globals.css,
// where the tokens are defined. A dark palette is then a change of that file alone.
const root = path.resolve(import.meta.dirname, "..");

/** Tailwind's palette as installed (black, white and every named scale), not a hand list. */
const theme = readFileSync(path.join(root, "node_modules/tailwindcss/theme.css"), "utf8");
const scales = [...new Set([...theme.matchAll(/--color-([a-z]+)-\d+:/g)].map((m) => m[1]!))];
const singles = [...new Set([...theme.matchAll(/--color-([a-z]+):/g)].map((m) => m[1]!))];

/** CSS's named colours (CSS Color 4), without transparent and currentcolor. */
const NAMED = `aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue
blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson
cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta
darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray
darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick
floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey
honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon
lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink
lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow
lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple
mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue
mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid
palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum
powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen
seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal
thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen`
  .split(/\s+/)
  .join("|");
const PROPERTY =
  "color|background|background-color|backgroundColor|fill|stroke|outline-color|outlineColor|" +
  "border(?:-[a-z]+)*-color|border[A-Z][a-zA-Z]*Color|caret-color|caretColor|accent-color|" +
  "accentColor|stop-color|stopColor|flood-color|floodColor|lighting-color|lightingColor";

const LITERALS: [string, RegExp][] = [
  // Not after href, url( or a slash, where # starts a fragment: href="#add" is not a colour.
  [
    "a hex colour",
    /(?<!href=["'{`]*|href:\s*["'`]|url\(|\/)#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/i,
  ],
  [
    "a colour function or gradient",
    /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|(?:repeating-)?(?:linear|radial|conic)-gradient)\(/i,
  ],
  [
    "a Tailwind palette class",
    new RegExp(
      `(?<![\\w-])[a-z][a-z-]*-(?:${singles.join("|")}|(?:${scales.join("|")})-\\d{2,3})(?:\\/\\d+)?(?![\\w-])`,
    ),
  ],
  ["an arbitrary colour value", new RegExp(`\\[(?:color:(?!var\\()[^\\]]*|(?:${NAMED}))\\]`, "i")],
  [
    "a named colour as a property's value",
    new RegExp(`(?<![\\w-])(?:${PROPERTY})\\s*[:=]\\s*["'{\`]*\\s*(?:${NAMED})(?![\\w-])`, "i"),
  ],
];

/**
 * The code without its comments, which name issues ("#106") that read like a hex colour.
 * Strings are skipped whole, so a "//" inside one ("//cdn.example/x") starts no comment.
 */
function code(source: string): string {
  let out = "";
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i]!;
    if (char === '"' || char === "'" || char === "`") {
      const end = source.indexOf(char, i + 1);
      const stop = end === -1 ? source.length : end;
      out += source.slice(i, stop + 1);
      i = stop;
    } else if (source.startsWith("/*", i) || source.startsWith("<!--", i)) {
      const close = source.startsWith("/*", i) ? "*/" : "-->";
      const end = source.indexOf(close, i + 2);
      i = end === -1 ? source.length : end + close.length - 1;
    } else if (source.startsWith("//", i) && source[i - 1] !== ":") {
      const end = source.indexOf("\n", i);
      i = end === -1 ? source.length : end - 1;
    } else {
      out += char;
    }
  }
  return out;
}
const problems = (source: string) =>
  LITERALS.filter(([, pattern]) => pattern.test(code(source))).map(([name]) => name);

describe("colours are tokens (plan for Phase 2, section 8)", () => {
  it("no file under src/app or src/components, but globals.css, holds a colour literal", () => {
    const files = ["src/app", "src/components"].flatMap((dir) =>
      (readdirSync(path.join(root, dir), { recursive: true }) as string[])
        .map((name) => path.join(dir, name))
        // A folder may be named like a file (src/app/dev-probe/module.mjs/).
        .filter((file) => /\.(?:[cm]?[jt]sx?|css|svg|html)$/.test(file))
        .filter((file) => statSync(path.join(root, file)).isFile()),
    );
    expect(files).toContain(path.join("src/app", "globals.css"));
    expect(files.length).toBeGreaterThan(20);
    const found = files
      .filter((file) => file !== path.join("src/app", "globals.css"))
      .flatMap((file) =>
        problems(readFileSync(path.join(root, file), "utf8")).map((what) => `${file}: ${what}`),
      );
    expect(found).toEqual([]);
  });

  it("reads Tailwind's palette from the installed package", () => {
    expect(singles).toEqual(expect.arrayContaining(["black", "white"]));
    expect(scales).toEqual(expect.arrayContaining(["red", "slate", "zinc", "mauve", "taupe"]));
  });

  it("finds each kind of literal, and passes token classes", () => {
    for (const literal of [
      'style={{ color: "#fff" }}',
      'className="bg-[#09672e]"',
      'const a = "//cdn.example/y"; const b = "#fff";',
      "background: rgb(0 0 0)",
      "color: oklch(0.45 0.12 150)",
      "fill: hsl(10 20% 30%)",
      "background: linear-gradient(red, blue)",
      'className="bg-[linear-gradient(var(--a),var(--b))]"',
      'className="text-white"',
      'className="bg-black/50"',
      'className="border-red-500"',
      'className="border-t-red-500"',
      'className="border-l-black"',
      'className="border-x-black"',
      'className="ring-offset-red-500"',
      'className="ring-offset-white"',
      'className="inset-ring-sky-300"',
      'className="hover:bg-mauve-500"',
      'className="bg-taupe-50/40"',
      'className="bg-[red]"',
      'className="text-[color:white]"',
      'style={{ color: "red" }}',
      "style={{ backgroundColor: 'Navy' }}",
      '<svg fill="white" />',
      "<path stroke='white' />",
      "<stop stopColor={'gold'} />",
      ".x { color: red; }",
      ".x { border-top-color: tomato }",
    ]) {
      expect(problems(literal), literal).not.toEqual([]);
    }
    for (const fine of [
      'className="bg-primary text-primary-foreground"',
      'className="bg-console text-console-ok border-border-strong"',
      "hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)]",
      'className="text-[color:var(--console-ok)]"',
      'href="#main"',
      'href="#add"',
      "<Link href={`#add`}>",
      'mask: "url(#fade)"',
      "{/* issue #106 */}",
      "// (#120)",
      "<!-- #fff -->",
      "const x = 1; // red, #abc",
      "bg-background/95",
      "bg-transparent",
      "whitespace-pre-wrap wrap-anywhere",
      'className="grid-cols-[46fr_54fr] [overflow-wrap:anywhere]"',
      'variant: "default"',
      "https://example.test/#fff",
    ]) {
      expect(problems(fine), fine).toEqual([]);
    }
  });

  it("the designer's tokens are in globals.css with the values of tokens.md, section 2.1", () => {
    // The table of section 2.1 ("PROPOSED additions", "Colours"), read from the design file.
    const design = readFileSync(path.join(root, "docs/business/design/tokens.md"), "utf8");
    const section = design.slice(design.indexOf("### 2.1 Colours"), design.indexOf("### 2.2"));
    const values = new Map<string, string>();
    for (const [, names, light] of section.matchAll(/^\| ([^|]+?) \| ([^|]+?) \|/gm)) {
      const tokens = [...names!.matchAll(/`--([a-z-]+)`/g)].map((m) => m[1]!);
      const colours = [...light!.matchAll(/`(oklch\([^`]+\))`/g)].map((m) => m[1]!);
      tokens.forEach((token, index) => values.set(token, colours[index] ?? ""));
    }
    expect([...values.keys()]).toEqual([
      "success",
      "success-soft",
      "danger",
      "danger-soft",
      "subtle-foreground",
      "border-strong",
      "console",
      "console-foreground",
      "console-ok",
      "console-bad",
      "console-dim",
    ]);
    const css = readFileSync(path.join(root, "src/app/globals.css"), "utf8");
    const rootBlock = css.slice(css.indexOf(":root {"), css.indexOf(".dark {"));
    for (const [token, value] of values) {
      expect(value, token).toMatch(/^oklch\(/);
      const defined = rootBlock.match(new RegExp(`\\n  --${token}: ([^;]+);`))?.[1];
      expect(defined, token).toBe(value);
      expect(css, token).toContain(`--color-${token}: var(--${token});`);
    }
  });
});
