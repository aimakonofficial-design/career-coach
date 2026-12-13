import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { moduleSpecifiers } from "./helpers/source-rules";

// The editor's Python tokeniser and its line model (plan phase 2, section 4.3; item L2c-1),
// read on the syntax tree: no HTML from strings and no document.write, and, until the colour
// layer arrives (L2c-2), no file of the site imports either of them.

const root = path.resolve(import.meta.dirname, "..");
const MODULES = ["src/runner/python-tokens.ts", "src/runner/colour-lines.ts"];
const FORBIDDEN = [
  "innerHTML",
  "outerHTML",
  "insertAdjacentHTML",
  "dangerouslySetInnerHTML",
  "write",
  "writeln",
];
// The importers allowed: the line model imports the tokeniser.
const ALLOWED: Record<string, string[]> = {
  "src/runner/colour-lines.ts": ["src/runner/python-tokens.ts"],
};
// Imports whose path is computed, which no rule can follow; each is checked by hand.
const COMPUTED = ["src/i18n/request.ts"]; // the messages of a locale, ../../messages/<locale>.json

/** Every identifier, property name and string the file holds. */
function names(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(path.join(root, file), "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const found: string[] = [];
  const walk = (node: ts.Node) => {
    if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node) || ts.isStringLiteralLike(node))
      found.push(node.text);
    node.forEachChild(walk);
  };
  walk(source);
  return found;
}

const sources = (readdirSync(path.join(root, "src"), { recursive: true }) as string[])
  .map((file) => path.join("src", file).split(path.sep).join("/"))
  .filter((file) => /\.[cm]?[jt]sx?$/.test(file) && !file.startsWith("src/generated/"))
  // (src/app has folders named like scripts: the routes worker.mjs and probe.mjs.)
  .filter((file) => statSync(path.join(root, file)).isFile());

/** Every module the file names: its imports (moduleSpecifiers) and `new URL(x, import.meta.url)`. */
function specifiers(file: string, source: string): (string | null)[] {
  const urls: (string | null)[] = [];
  const walk = (node: ts.Node) => {
    if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "URL" &&
      node.arguments?.[1]?.getText() === "import.meta.url"
    ) {
      const first = node.arguments[0]!;
      urls.push(ts.isStringLiteralLike(first) ? first.text : null);
    }
    node.forEachChild(walk);
  };
  walk(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true));
  return [...moduleSpecifiers(file, source), ...urls];
}

/** The module a specifier names, as a path from the root without extension; null if not ours. */
function resolve(from: string, specifier: string): string | null {
  const bare = specifier.startsWith("@/")
    ? path.posix.join("src", specifier.slice(2))
    : specifier.startsWith(".")
      ? path.posix.join(path.posix.dirname(from), specifier)
      : null;
  return bare?.replace(/\.[cm]?[jt]sx?$/, "") ?? null;
}

describe("the Python tokeniser and line model (plan item L2c-1)", () => {
  it.each(MODULES)(
    "%s holds no innerHTML, outerHTML, insertAdjacentHTML, dangerouslySetInnerHTML or document.write",
    (file) => {
      const used = names(file);
      for (const name of FORBIDDEN) expect(used, name).not.toContain(name);
    },
  );

  it("the pin finds what it is for", () => {
    const probe = (code: string) => {
      const source = ts.createSourceFile("x.ts", code, ts.ScriptTarget.Latest, true);
      const found: string[] = [];
      const walk = (node: ts.Node) => {
        if (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) found.push(node.text);
        node.forEachChild(walk);
      };
      walk(source);
      return FORBIDDEN.filter((name) => found.includes(name));
    };
    expect(probe("el.innerHTML = t;")).toEqual(["innerHTML"]);
    expect(probe("el['outerHTML'] = t;")).toEqual(["outerHTML"]);
    expect(probe("document.write(t);")).toEqual(["write"]);
    expect(probe("el.textContent = t;")).toEqual([]);
  });

  it("no file of the site imports either module, but the line model the tokeniser", () => {
    expect(sources.length).toBeGreaterThan(50);
    const importers: string[] = [];
    const computed: string[] = [];
    for (const file of sources) {
      for (const specifier of specifiers(file, readFileSync(path.join(root, file), "utf8"))) {
        if (specifier === null) {
          computed.push(file);
          continue;
        }
        const target = resolve(file, specifier);
        const named = MODULES.find((module) => module.replace(/\.ts$/, "") === target);
        if (named && !ALLOWED[file]?.includes(named)) importers.push(`${file} -> ${named}`);
      }
    }
    expect(importers).toEqual([]);
    expect([...new Set(computed)]).toEqual(COMPUTED);
  });

  it("the import check sees an import of either module, by alias, relative path or URL, from any script", () => {
    const find = (file: string, code: string) =>
      specifiers(file, code).map((specifier) => specifier && resolve(file, specifier));
    expect(
      find("src/components/lesson/x.tsx", 'import { a } from "@/runner/python-tokens";'),
    ).toEqual(["src/runner/python-tokens"]);
    expect(
      find("src/components/lesson/x.tsx", 'const m = import("../../runner/colour-lines");'),
    ).toEqual(["src/runner/colour-lines"]);
    expect(
      find(
        "src/app/x/worker.mjs",
        'new Worker(new URL("../../runner/colour-lines.ts", import.meta.url));',
      ),
    ).toEqual(["src/runner/colour-lines"]);
    expect(find("src/app/x/y.js", 'export { a } from "../../runner/python-tokens.js";')).toEqual([
      "src/runner/python-tokens",
    ]);
  });
});
