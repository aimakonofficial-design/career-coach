import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Every colour is a token (decision 0011 Q22; plan for Phase 2, sections 8 and 9): no file
// under src/app or src/components holds a colour of its own, except src/app/globals.css,
// where the tokens are defined. A dark palette is then a change of that file alone.
const root = path.resolve(import.meta.dirname, "..");
const LITERALS: [string, RegExp][] = [
  ["a hex colour", /#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b/i],
  ["a colour function", /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i],
  [
    "a Tailwind palette class",
    /\b(?:text|bg|border|ring|outline|fill|stroke|from|via|to|decoration|accent|caret|shadow|divide|placeholder)-(?:white|black|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3})\b/,
  ],
];
/** Comments are left out: they name issues ("#106"), which read like a hex colour. */
const code = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const problems = (source: string) =>
  LITERALS.filter(([, pattern]) => pattern.test(code(source))).map(([name]) => name);

describe("colours are tokens (plan for Phase 2, section 8)", () => {
  it("no file under src/app or src/components, but globals.css, holds a colour literal", () => {
    const files = ["src/app", "src/components"].flatMap((dir) =>
      (readdirSync(path.join(root, dir), { recursive: true }) as string[])
        .filter((name) => /\.(tsx?|css)$/.test(name))
        .map((name) => path.join(dir, name)),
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

  it("finds each kind of literal, and passes token classes", () => {
    for (const literal of [
      'style={{ color: "#fff" }}',
      'className="bg-[#09672e]"',
      "background: rgb(0 0 0)",
      "color: oklch(0.45 0.12 150)",
      "fill: hsl(10 20% 30%)",
      'className="text-white"',
      'className="bg-black/50"',
      'className="border-red-500"',
    ]) {
      expect(problems(literal), literal).not.toEqual([]);
    }
    for (const fine of [
      'className="bg-primary text-primary-foreground"',
      'className="bg-console text-console-ok border-border-strong"',
      "hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)]",
      'href="#main"',
      "{/* issue #106 */}",
      "// (#120)",
      "bg-background/95",
    ]) {
      expect(problems(fine), fine).toEqual([]);
    }
  });

  it("the designer's tokens are defined in globals.css", () => {
    const css = readFileSync(path.join(root, "src/app/globals.css"), "utf8");
    for (const token of [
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
    ]) {
      expect(css, token).toMatch(new RegExp(`\\n  --${token}: oklch\\(`));
      expect(css, token).toContain(`--color-${token}: var(--${token});`);
    }
  });
});
