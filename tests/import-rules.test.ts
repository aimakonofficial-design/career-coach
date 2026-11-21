import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");

async function lint(file: string, code: string): Promise<string[]> {
  const eslint = new ESLint({ cwd: root });
  const [result] = await eslint.lintText(code, { filePath: path.join(root, file) });
  return (result?.messages ?? []).filter((m) => m.severity === 2).map((m) => m.ruleId ?? "");
}

describe("what code outside src/server may import", () => {
  const page = "src/app/[locale]/probe/page.tsx";
  const forbidden = [
    'import { content } from "@/server/content";',
    'import type { ContentStore } from "@/server/content";',
    'export * from "@/server/content";',
    'import { content } from "@/server/content.ts";',
    'import { content } from "../../../server/content";',
    'import { content } from "@/server/../server/content";',
    'import { adminRepo } from "@/server/repositories/admin";',
    'import { adminRepo } from "../../../server/repositories/admin";',
    'import { PrismaClient } from "@/generated/prisma/client";',
    'import { PrismaClient } from "../../../generated/prisma/client";',
    'import { PrismaClient } from "@prisma/client";',
    'export const x = async () => (await import("@/server/content")).content();',
    'export const x = async () => import("../../../server/repositories/admin");',
    'export const x = async () => import("@/generated/prisma/client");',
    'export const x = async () => import("@prisma/client");',
  ];

  it("forbids the content store, the operator repository and the Prisma client, by any spelling", async () => {
    for (const code of forbidden) {
      for (const file of [
        page,
        "src/components/probe.tsx",
        "src/lib/probe.ts",
        "src/middleware.ts",
      ]) {
        const rules = await lint(file, `${code}\n`);
        expect(
          rules.some((r) => r === "no-restricted-imports" || r === "no-restricted-syntax"),
          `${file}: ${code}`,
        ).toBe(true);
      }
    }
  }, 60_000);

  it("allows the access layer, and everything inside src/server", async () => {
    const restricted = (rules: string[]) =>
      rules.filter((r) => r === "no-restricted-imports" || r === "no-restricted-syntax");
    expect(
      restricted(await lint(page, 'import { courseAccess } from "@/server/course-access";\n')),
    ).toEqual([]);
    expect(
      restricted(await lint(page, 'import type { CompiledCourse } from "@/content/compiled";\n')),
    ).toEqual([]);
    for (const code of forbidden.slice(0, 1).concat(forbidden[8]!)) {
      expect(restricted(await lint("src/server/probe.ts", `${code}\n`)), code).toEqual([]);
    }
  }, 60_000);

  it("in src, only the access layer imports the content store and nothing imports the operator repository", () => {
    const files = (readdirSync(path.join(root, "src"), { recursive: true }) as string[]).filter(
      (name) => /\.(ts|tsx)$/.test(name) && !name.startsWith("generated"),
    );
    expect(files.length).toBeGreaterThan(20);
    const importing = (pattern: RegExp) =>
      files.filter((name) => pattern.test(readFileSync(path.join(root, "src", name), "utf8")));
    expect(importing(/from "(\.\/|\.\.\/|@\/server\/)content"/).sort()).toEqual([
      "server/course-access.ts",
    ]);
    expect(importing(/repositories\/admin|from "\.\/admin"/)).toEqual([]);
  });
});

/** The source without its leading comments and blank lines. */
const body = (source: string) => source.replace(/^(\s+|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*/, "");
const startsWithUseServer = (source: string) => /^["']use server["']/.test(body(source));
/** A "use server" directive anywhere, also inside a function. */
const hasUseServer = (source: string) => /^\s*["']use server["'];?\s*$/m.test(source);

/** What is wrong with a file of src/server/actions/, in words; empty when nothing is. */
function actionFileProblems(source: string): string[] {
  const problems: string[] = [];
  if (!startsWithUseServer(source)) problems.push('does not start with "use server"');
  const specifiers = [
    ...source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"']+)["']/g),
  ].map((match) => match[1] ?? "");
  for (const specifier of specifiers) {
    if (/(^|\/)db(\.[cm]?[jt]s)?$|generated\/prisma|^@prisma\/client/.test(specifier)) {
      problems.push(`imports the database client (${specifier})`);
    }
  }
  if (!specifiers.some((specifier) => /^(\.\.\/guard|@\/server\/guard)$/.test(specifier))) {
    problems.push("does not import guard from src/server/guard");
  }
  if (/\b(const|let|var|function|class)\s+guard\b|\bas\s+guard\b/.test(source)) {
    problems.push("gives the name guard to something else");
  }
  const exports = source.split("\n").filter((line) => /^\s*export\b/.test(line));
  if (exports.length === 0) problems.push("exports nothing");
  for (const line of exports) {
    if (!/^export const [A-Za-z_$][\w$]* = guard\(/.test(line)) {
      problems.push(`an export is not made by guard(): ${line.trim()}`);
    }
  }
  return problems;
}

describe("server actions and the guard (plan phase 2, sections 4.5 and 6)", () => {
  const server = path.join(root, "src", "server");
  const sources = (dir: string) =>
    existsSync(dir)
      ? (readdirSync(dir, { recursive: true }) as string[])
          .filter((name) => /\.(ts|tsx)$/.test(name))
          .map((name) => ({ name, source: readFileSync(path.join(dir, name), "utf8") }))
      : [];

  it('guard.ts is not a "use server" file: its exports must not become endpoints', () => {
    const source = readFileSync(path.join(server, "guard.ts"), "utf8");
    expect(startsWithUseServer(source)).toBe(false);
    expect(hasUseServer(source)).toBe(false);
    expect(source).toMatch(/export function guard\b/);
    // The checks themselves: a directive is seen first, after comments, and inside a function.
    expect(startsWithUseServer('"use server";\nexport {};')).toBe(true);
    expect(startsWithUseServer("// why\n/* and\n how */\n\n'use server'\n")).toBe(true);
    expect(startsWithUseServer('import x from "y";\n"use server";')).toBe(false);
    expect(hasUseServer('export async function f() {\n  "use server";\n}')).toBe(true);
    expect(hasUseServer('// not a "use server" file\n')).toBe(false);
  });

  const good = [
    '"use server";',
    'import { z } from "zod";',
    'import { guard } from "../guard";',
    "const limit = { bucket: 'markRead', max: 30, windowSeconds: 60 };",
    "export const markRead = guard({ name: 'markRead', schema: z.object({}), limit }, async () => 1);",
    "export const other = guard(",
    "  { name: 'other', schema: z.object({}), limit },",
    "  async ({ repos }) => repos.users.getSelf(),",
    ");",
  ].join("\n");

  it("the action-file check accepts a guarded action and names each way of going wrong", () => {
    expect(actionFileProblems(good)).toEqual([]);
    expect(actionFileProblems(good.replace("../guard", "@/server/guard"))).toEqual([]);
    const wrong: [string, string, RegExp][] = [
      ['"use server";\n', "", /does not start with "use server"/],
      ['"use server";', '"use client";', /does not start with "use server"/],
      ["export const other = guard(", "export const other = wrap(", /not made by guard\(\)/],
      ["export const other = guard(", "export async function other() {}\nguard(", /not made by/],
      [");", ");\nexport default markRead;", /not made by guard\(\)/],
      [");", ");\nexport { limit };", /not made by guard\(\)/],
      [");", ');\nexport * from "../guard";', /not made by guard\(\)/],
      ["export const markRead = guard(", "export const markRead = async () => guard(", /not made/],
      ['import { z } from "zod";', 'import { db } from "../db";', /imports the database client/],
      ['import { z } from "zod";', 'import { db } from "@/server/db";', /imports the database/],
      ['import { z } from "zod";', 'import { db } from "./db";', /imports the database client/],
      ['import { z } from "zod";', 'import { db } from "../db.ts";', /imports the database/],
      ['import { z } from "zod";', 'import "@/generated/prisma/client";', /imports the database/],
      ['import { z } from "zod";', 'import { P } from "../../generated/prisma/client";', /imports/],
      ['import { z } from "zod";', 'import { P } from "@prisma/client";', /imports the database/],
      ['import { z } from "zod";', 'const { db } = await import("../db");', /imports the database/],
      ['import { z } from "zod";', 'const { db } = require("../db");', /imports the database/],
      ['import { guard } from "../guard";', "const guard = (o, h) => h;", /does not import guard/],
      ['import { guard } from "../guard";', 'import { guard } from "./fake";', /does not import/],
      ["const limit", "function guard() {}\nconst limit", /gives the name guard/],
      ['import { z } from "zod";', 'import { x as guard } from "zod";', /gives the name guard/],
    ];
    for (const [from, to, problem] of wrong) {
      expect(good).toContain(from);
      expect(actionFileProblems(good.replace(from, to)).join("; "), to).toMatch(problem);
    }
    const none = good.split("\n").filter((line) => !/^export|^  |^\);/.test(line));
    expect(actionFileProblems(none.join("\n"))).toEqual(["exports nothing"]);
  });

  it('every file in src/server/actions is a guarded "use server" file without the database client', () => {
    // The folder arrives with plan item A1; until then there is nothing to check here.
    for (const { name, source } of sources(path.join(server, "actions"))) {
      if (/\.test\.ts$/.test(name)) continue;
      expect(actionFileProblems(source), `src/server/actions/${name}`).toEqual([]);
    }
  });

  it("nothing under src/server can run code from text or start a process", () => {
    const banned: [string, RegExp][] = [
      ["eval(", /\beval\s*\(/],
      ["new Function", /\bnew\s+Function\b/],
      ["the vm module", /["'](node:)?vm["']/],
      ["the child_process module", /["'](node:)?child_process["']/],
    ];
    const hits = (source: string) =>
      banned.filter(([, pattern]) => pattern.test(source)).map(([what]) => what);
    const files = sources(server);
    expect(files.length).toBeGreaterThan(10);
    for (const { name, source } of files) {
      expect(hits(source), `src/server/${name}`).toEqual([]);
    }
    // The patterns themselves.
    expect(hits("const x = eval (code);")).toEqual(["eval("]);
    expect(hits("new  Function('return 1')")).toEqual(["new Function"]);
    expect(hits('import vm from "node:vm";')).toEqual(["the vm module"]);
    expect(hits("require('vm')")).toEqual(["the vm module"]);
    expect(hits('import { spawn } from "node:child_process";')).toEqual([
      "the child_process module",
    ]);
    expect(hits('await import("child_process")')).toEqual(["the child_process module"]);
    expect(hits("const retrieval = medieval(functions);")).toEqual([]);
  });
});

describe("pnpm course-access, as the owner types it", () => {
  const run = (...args: string[]) =>
    spawnSync("pnpm", ["course-access", ...args], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, DATABASE_URL: "" },
    });

  it("reaches this project's script (the name is not one of pnpm's own commands)", () => {
    const none = run();
    expect(none.status).toBe(1);
    expect(none.stderr).toContain("course-access: usage: pnpm course-access admin <email>");
  }, 60_000);

  it("reports wrong arguments and unknown tracks without needing a database", () => {
    const track = run("enroll", "someone@example.test", "no-such-track");
    expect(track.status).toBe(1);
    expect(track.stderr).toContain('course-access: there is no track "no-such-track"');
    expect(track.stdout).not.toContain("Database:");
  }, 60_000);
});
