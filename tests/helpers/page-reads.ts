import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { moduleSpecifiers } from "./source-rules";

// What a page reads, on the syntax tree of the TypeScript compiler: the modules it names and
// the members it reads. Comments and strings do not count. Used by tests/path-page-reads.test.ts
// (the architect's ruling on #160, section 4; reviews of #161).

const root = path.resolve(import.meta.dirname, "..", "..");

function parse(name: string, source: string): ts.SourceFile {
  const kind = /\.[jt]sx$/.test(name) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, kind);
}

function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  node.forEachChild((child) => walk(child, visit));
}

/**
 * A module named in `file` (a path relative to the repository), as one spelling: `@/` and
 * relative paths become `src/…` without a file suffix or a trailing `/index`; a package stays
 * as named; null for a path that is computed.
 */
export function resolveSpecifier(file: string, specifier: string | null): string | null {
  if (specifier === null) return null;
  let target = specifier;
  // Normalised, so that `@/server/./db`, `@/server//db` and `@/server/x/../db` are the client
  // too (security R2 on #161).
  if (target.startsWith("@/")) target = path.posix.normalize(`src/${target.slice(2)}`);
  else if (target.startsWith(".")) {
    target = path.relative(root, path.resolve(root, path.dirname(file), target));
  }
  return target
    .split(path.sep)
    .join("/")
    .replace(/\.[cm]?[jt]sx?$/, "")
    .replace(/\/index$/, "");
}

/**
 * Every member name the source reads: `a.b`, `a?.b`, `a?.b?.()`, `a["b"]`, and the names
 * taken by destructuring (`const { b } = a`, `const { b: c } = a`).
 */
export function memberReads(name: string, source: string): Set<string> {
  const reads = new Set<string>();
  walk(parse(name, source), (node) => {
    if (ts.isPropertyAccessExpression(node)) reads.add(node.name.text);
    else if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression))
      reads.add(node.argumentExpression.text);
    else if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const key = node.propertyName ?? node.name;
      if (ts.isIdentifier(key) || ts.isStringLiteralLike(key)) reads.add(key.text);
    }
  });
  return reads;
}

/** The members of the type `CourseAccess` in src/server/course-access.ts, by name. */
export function courseAccessKeys(): string[] {
  const file = "src/server/course-access.ts";
  const tree = parse(file, readFileSync(path.join(root, file), "utf8"));
  const keys: string[] = [];
  walk(tree, (node) => {
    if (
      ts.isTypeAliasDeclaration(node) &&
      node.name.text === "CourseAccess" &&
      ts.isTypeLiteralNode(node.type)
    ) {
      for (const member of node.type.members) {
        if (member.name && ts.isIdentifier(member.name)) keys.push(member.name.text);
      }
    }
  });
  return keys;
}

/**
 * The folders under `localeDir` (src/app/[locale]) that hold the page of a route, wherever
 * route groups put it: `(app)/path/page.tsx` serves `/path` as `path/page.tsx` does.
 */
export function routeFolders(localeDir: string, route: string): string[] {
  const found: string[] = [];
  const visit = (dir: string, segments: string[]) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const group = /^\(.*\)$/.test(entry.name);
        visit(full, group ? segments : [...segments, entry.name]);
      } else if (entry.name === "page.tsx" && segments.join("/") === route) found.push(dir);
    }
  };
  visit(localeDir, []);
  return found;
}

/** Every .ts and .tsx file in a folder and below it. */
export function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

/** Modules no file of the path page may name, in the spelling of `resolveSpecifier`. */
const FORBIDDEN_MODULE =
  /^src\/server\/(content|fingerprints|db)$|^src\/server\/repositories(\/|$)|^src\/generated(\/|$)|^@prisma\//;

/**
 * What is wrong with one file of the path page, in words; empty when nothing is. `file` is
 * relative to the repository. It may name no content store, fingerprints, database client,
 * generated client or repository, by any spelling, nor a module whose name is computed; it may
 * read no member of `CourseAccess` but those `allowed`. The page itself must read `pathState`.
 */
export function pathPageProblems(
  file: string,
  source: string,
  { isPage, forbiddenReads }: { isPage: boolean; forbiddenReads: readonly string[] },
): string[] {
  const problems: string[] = [];
  for (const specifier of moduleSpecifiers(file, source)) {
    const target = resolveSpecifier(file, specifier);
    if (target === null) problems.push("names a module it computes");
    else if (FORBIDDEN_MODULE.test(target)) problems.push(`imports ${target}`);
  }
  const reads = memberReads(file, source);
  for (const reader of forbiddenReads) if (reads.has(reader)) problems.push(`reads ${reader}`);
  if (isPage && !reads.has("pathState")) problems.push("does not read pathState");
  return problems;
}
