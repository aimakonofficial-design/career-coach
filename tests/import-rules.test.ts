import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, type Dirent } from "node:fs";
import path from "node:path";
import { ESLint } from "eslint";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  actionFileProblems,
  actionFolderProblems,
  bannedApis,
  moduleSpecifiers,
  countUseServer,
  guardImportProblems,
  routeFileProblems,
} from "./helpers/source-rules";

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
    'import { contentFingerprints } from "@/server/fingerprints";',
    'import { contentFingerprints } from "../../../server/fingerprints.ts";',
    'export const x = async () => import("@/server/fingerprints");',
    'import { signInAttemptsRepo } from "@/server/repositories/sign-in-attempts";',
    'import { signInAttemptsRepo } from "../../../server/repositories/sign-in-attempts.ts";',
    'export const x = async () => import("@/server/repositories/sign-in-attempts");',
  ];

  it("forbids the content store, its fingerprints, the operator repository and the Prisma client, by any spelling", async () => {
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

  it("in src, only the access layer and the fingerprint reader import the content store and nothing imports the operator repository", () => {
    const files = (readdirSync(path.join(root, "src"), { recursive: true }) as string[]).filter(
      (name) => /\.(ts|tsx)$/.test(name) && !name.startsWith("generated"),
    );
    expect(files.length).toBeGreaterThan(20);
    const importing = (pattern: RegExp) =>
      files.filter((name) => pattern.test(readFileSync(path.join(root, "src", name), "utf8")));
    // The second reader hands fingerprints to repositories and nothing else (plan item D1).
    expect(importing(/from "(\.\/|\.\.\/|@\/server\/)content"/).sort()).toEqual([
      "server/course-access.ts",
      "server/fingerprints.ts",
    ]);
    expect(importing(/repositories\/admin|from "\.\/admin"/)).toEqual([]);
  });

  it("only the sign-in limit imports its repository (plan for Phase 2, section 5.2)", () => {
    const files = (readdirSync(path.join(root, "src"), { recursive: true }) as string[]).filter(
      (name) => /\.(ts|tsx)$/.test(name) && !name.startsWith("generated"),
    );
    const importers = files.filter((name) =>
      /sign-in-attempts["'.]/.test(readFileSync(path.join(root, "src", name), "utf8")),
    );
    expect(importers.filter((name) => !/\.test\.ts$/.test(name))).toEqual([
      "server/sign-in-limit.ts",
    ]);
  });

  it("fingerprints stay in the build, the store's types and the repositories that compare them", () => {
    const files = (readdirSync(path.join(root, "src"), { recursive: true }) as string[]).filter(
      (name) => /\.(ts|tsx)$/.test(name) && !name.startsWith("generated"),
    );
    const source = (name: string) => readFileSync(path.join(root, "src", name), "utf8");
    const production = files.filter((name) => !/\.test\.tsx?$/.test(name));
    // Whoever names the field or the column is on this list on purpose. A page, a component,
    // an action or a route never is: they get a boolean from a repository.
    expect(
      production
        .filter((name) => /contentHash|content_hash|itemHash|item_hash/i.test(source(name)))
        .sort(),
    ).toEqual([
      "content/compile.ts",
      "content/compiled.ts",
      "server/fingerprints.ts",
      "server/repositories/lesson-progress.ts",
      "server/repositories/practice-code.ts",
      "server/repositories/review-items.ts",
    ]);
    // The reader is imported only inside src/server, and never by an action file.
    const importers = production.filter((name) => /from "[^"]*\/fingerprints"/.test(source(name)));
    expect(importers.filter((name) => !/^server\/(?!actions\/)/.test(name))).toEqual([]);
    // No repository takes a fingerprint as an argument: it reads the content's.
    for (const name of [
      "lesson-progress.ts",
      "practice-code.ts",
      "quiz-attempts.ts",
      "review-items.ts",
      "projects.ts",
    ]) {
      const repository = source(`server/repositories/${name}`);
      const signatures = repository.match(/^    async \w+\([^)]*\)/gm) ?? [];
      expect(signatures.length, name).toBeGreaterThanOrEqual(2);
      expect(signatures.filter((signature) => /hash|fingerprint/i.test(signature))).toEqual([]);
    }
  });

  it("only the attempt repository writes quiz attempts, by the client or by SQL (plan item QZ1)", () => {
    const files = (readdirSync(path.join(root, "src"), { recursive: true }) as string[]).filter(
      (name) => /\.(ts|tsx)$/.test(name) && !name.startsWith("generated") && !/\.test\./.test(name),
    );
    const source = (name: string) => readFileSync(path.join(root, "src", name), "utf8");
    const writes =
      /quizAttempt\.(create|createMany|createManyAndReturn|update|updateMany|upsert|delete|deleteMany)\b|(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+"?quiz_attempts/i;
    expect(files.filter((name) => writes.test(source(name)))).toEqual([
      "server/repositories/quiz-attempts.ts",
    ]);
    const repository = source("server/repositories/quiz-attempts.ts");
    expect(repository.match(/quizAttempt\.\w+/g)?.filter((call) => writes.test(call))).toEqual([
      "quizAttempt.create",
    ]);
    for (const write of [
      "tx.quizAttempt.create({",
      "db.quizAttempt.updateMany({",
      'INSERT INTO "quiz_attempts"',
      "delete from quiz_attempts",
    ]) {
      expect(writes.test(write), write).toBe(true);
    }
    expect(writes.test("db.quizAttempt.findMany({")).toBe(false);
  });

  it("only the review repository writes review rows, by the client or by SQL (plan item V1)", () => {
    const files = (readdirSync(path.join(root, "src"), { recursive: true }) as string[]).filter(
      (name) => /\.(ts|tsx)$/.test(name) && !name.startsWith("generated") && !/\.test\./.test(name),
    );
    const source = (name: string) => readFileSync(path.join(root, "src", name), "utf8");
    const writes =
      /reviewItem\.(create|createMany|createManyAndReturn|update|updateMany|upsert|delete|deleteMany)\b|(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+"?review_items/i;
    expect(files.filter((name) => writes.test(source(name)))).toEqual([
      "server/repositories/review-items.ts",
    ]);
    for (const write of ["tx.reviewItem.updateMany({", 'INSERT INTO "review_items"']) {
      expect(writes.test(write), write).toBe(true);
    }
    expect(writes.test("db.reviewItem.findMany({")).toBe(false);
  });

  it("accepted answers leave the access layer only through the quiz and review actions: one caller each (QZ1, V1)", () => {
    const files = (readdirSync(path.join(root, "src"), { recursive: true }) as string[]).filter(
      (name) => /\.(ts|tsx)$/.test(name) && !name.startsWith("generated") && !/\.test\./.test(name),
    );
    const source = (name: string) => readFileSync(path.join(root, "src", name), "utf8");
    const naming = (pattern: RegExp) => files.filter((name) => pattern.test(source(name))).sort();
    // The access layer defines both; the pure grader is quiz.ts's, called by the access layer.
    expect(naming(/\bgradeQuiz\b/)).toEqual([
      "server/actions/quiz.ts",
      "server/course-access.ts",
      "server/quiz.ts",
    ]);
    expect(naming(/\bgradeReviewItem\b/)).toEqual([
      "server/actions/review.ts",
      "server/course-access.ts",
    ]);
    // Called as the access layer's method by exactly one action each, once.
    expect(naming(/\.gradeQuiz\(/)).toEqual(["server/actions/quiz.ts"]);
    expect(naming(/\.gradeReviewItem\(/)).toEqual(["server/actions/review.ts"]);
    expect(source("server/actions/quiz.ts").match(/\bgradeQuiz\b/g)).toHaveLength(1);
    expect(source("server/actions/review.ts").match(/\bgradeReviewItem\b/g)).toHaveLength(1);
  });

  it("a checklist key is made only from the content, by the content reader for repositories", () => {
    const files = (readdirSync(path.join(root, "src"), { recursive: true }) as string[]).filter(
      (name) => /\.(ts|tsx)$/.test(name) && !name.startsWith("generated") && !/\.test\./.test(name),
    );
    const source = (name: string) => readFileSync(path.join(root, "src", name), "utf8");
    // The key is the deliverable's id (plan item DK1), checked on read by checklistOf. Pages
    // get keys later through the access layer (J1), which joins this list then.
    expect(files.filter((name) => /from "[^"]*\/deliverable-id"/.test(source(name)))).toEqual([
      "server/fingerprints.ts",
    ]);
    // Nothing makes a key from a title any more.
    expect(files.filter((name) => /deliverable-?key/i.test(source(name)))).toEqual([]);
  });

  it("the record of grants is written by the operator repository only, and only ever added to", () => {
    const files = (readdirSync(path.join(root, "src"), { recursive: true }) as string[]).filter(
      (name) => /\.(ts|tsx)$/.test(name) && !name.startsWith("generated"),
    );
    const source = (name: string) => readFileSync(path.join(root, "src", name), "utf8");
    // No other module reaches the table, by the client or by SQL.
    expect(files.filter((name) => /accessGrant|access_grants/i.test(source(name)))).toEqual([
      "server/repositories/admin.ts",
    ]);
    const admin = source("server/repositories/admin.ts");
    expect(admin.match(/accessGrant\.\w+/g)).toEqual(["accessGrant.create"]);
    // Nothing but the repository itself (and a type) is exported: the record cannot be
    // written without its grant.
    expect(admin.match(/^export (?!type )[^\n]*/gm)).toEqual([
      "export function adminRepo(db: Db) {",
    ]);
  });
});

describe("server actions and the guard (plan phase 2, sections 4.5 and 6)", () => {
  const src = path.join(root, "src");
  const server = path.join(src, "server");
  /** Every file under a folder, with its source; nothing when the folder does not exist. */
  const sources = (dir: string, only = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/) =>
    existsSync(dir)
      ? (readdirSync(dir, { recursive: true, withFileTypes: true }) as Dirent[])
          .filter((entry) => entry.isFile() && only.test(entry.name))
          .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
          .filter((name) => !name.startsWith(`generated${path.sep}`))
          .sort()
          .map((name) => ({ name, source: readFileSync(path.join(dir, name), "utf8") }))
      : [];

  const good = [
    "// A comment may come first.",
    '"use server";',
    'import { z } from "zod";',
    'import { guard, type Result } from "../guard";',
    "const limit = { bucket: 'markRead', max: 30, windowSeconds: 60 };",
    "export type MarkRead = Result<number>;",
    "export interface Options { n: number }",
    "export const markRead = guard({ name: 'markRead', schema: z.object({}), limit }, async () => 1);",
    "export const other = guard(",
    "  { name: 'other', schema: z.object({}), limit },",
    "  async ({ repos }) => repos.users.getSelf(),",
    ");",
  ].join("\n");
  const problems = (source: string) => actionFileProblems("actions/lesson.ts", source);

  it("the action-file check accepts guarded actions, with types beside them", () => {
    expect(problems(good)).toEqual([]);
    // A handler may refuse, with the refuse of the guard module.
    const refusing = good
      .replace("{ guard, type Result }", "{ guard, refuse, type Result }")
      .replace("async () => 1);", "async () => refuse('not_found'));")
      .replace("repos.users.getSelf(),", "(await repos.users.getSelf()) ?? refuse('not_found'),");
    expect(refusing).toContain("?? refuse('not_found')");
    expect(problems(refusing)).toEqual([]);
    expect(problems(refusing.replace('"../guard"', '"@/server/guard"'))).toEqual([]);
    expect(problems(good.replace('"../guard"', '"@/server/guard"'))).toEqual([]);
    expect(problems(good.replace('"use server";', "'use server'"))).toEqual([]);
  });

  it("the action-file check names each way of going wrong", () => {
    const zod = 'import { z } from "zod";';
    const guardImport = 'import { guard, type Result } from "../guard";';
    const other = "export const other = guard(";
    const wrong: [string, string, RegExp][] = [
      // The directive.
      ['"use server";\n', "", /does not start with "use server"/],
      ['"use server";', '"use client";', /does not start with "use server"/],
      ['"use server";\n' + zod, zod + '\n"use server";', /does not start with "use server"/],
      ['"use server";', "`use server`;", /does not start with "use server"/],
      [
        "async () => 1);",
        'async () => { "use server"; return 1; });',
        /more than one "use server"/,
      ],
      // Exports that are not one const made by a two-argument guard().
      [other, "export const other = wrap(", /not one const made by guard\(\)/],
      [other, "export async function other() {}\nguard(", /not made by guard\(\)/],
      [other, "export let other = guard(", /not one const made by guard\(\)/],
      [other, "export const other = async () => guard(", /not one const made by guard\(\)/],
      [other, "export const other = await guard(", /not one const made by guard\(\)/],
      [other, "export const other = (0, guard)(", /not one const made by guard\(\)/],
      [other, "export const other = guard.call(null, ", /not one const made by guard\(\)/],
      [other, "export const { x } = guard(", /not one const made by guard\(\)/],
      [");", ") as never;", /not one const made by guard\(\)/],
      [");", "), unguarded = async () => 1;", /not one const made by guard\(\)/],
      [");", "),\n  unguarded = async () => 1;", /not one const made by guard\(\)/],
      [");", ");\nexport default markRead;", /not made by guard\(\)/],
      [");", ");\nexport default guard({}, async () => 1);", /not made by guard\(\)/],
      [");", ");\nexport { limit };", /not made by guard\(\)/],
      [");", ");\nexport { limit as sneaky };", /not made by guard\(\)/],
      [");", ');\nexport * from "../guard";', /not made by guard\(\)/],
      [");", ');\nexport { createGuard } from "../guard";', /not made by guard\(\)/],
      [");", ");\nexport class Thing {}", /not made by guard\(\)/],
      [");", ");\nexport enum Kind { A }", /not made by guard\(\)/],
      [");", ");\nexports.sneaky = async () => 1;", /assigns exports by hand/],
      [");", ");\nmodule.exports = { sneaky: async () => 1 };", /assigns exports by hand/],
      // The guard's arguments: nobody but guard.ts supplies the session check.
      ["async () => 1);", "async () => 1, { auth: async () => ({}) });", /exactly the options/],
      ["async () => 1);", "async () => 1, undefined);", /exactly the options and the handler/],
      ["{ name: 'markRead', schema: z.object({}), limit }, async () => 1", "...args", /exactly/],
      ["{ name: 'markRead', schema: z.object({}), limit }, async () => 1", "limit", /exactly/],
      // Which guard it is.
      [guardImport, 'import { guard } from "./fake";', /does not import guard from src\/server/],
      [
        guardImport,
        'import type { Result } from "../guard";\nimport { guard } from "./fake";',
        /does not import guard/,
      ],
      [guardImport, 'import { guard } from "./guard";', /imports a guard from \.\/guard/],
      [guardImport, 'import { guard } from "../../lib/guard";', /imports a guard from/],
      [guardImport, 'import { Result as guard } from "../guard";', /does not import guard/],
      [guardImport, 'import type { guard } from "../guard";', /does not import guard/],
      [guardImport, 'import { type guard } from "../guard";', /does not import guard/],
      [guardImport, 'import guard from "../guard";', /imports the whole guard module/],
      [guardImport, 'import * as guard from "../guard";', /imports the whole guard module/],
      [guardImport, "const guard = (o: unknown, h: unknown) => h;", /does not import guard/],
      [guardImport, guardImport + '\nimport { guard } from "./fake";', /gives the name guard/],
      ["const limit", "function guard() {}\nconst limit", /gives the name guard to something else/],
      [
        "const limit",
        "const wrap = (guard: unknown) => guard;\nconst limit",
        /gives the name guard/,
      ],
      ["const limit", "const alias = guard;\nconst limit", /passes guard around/],
      ["const limit", "const { guard: g } = { guard: 1 };\nconst limit", /gives the name guard/],
      [zod, 'import { x as guard } from "zod";', /gives the name guard to something else/],
      // refuse: only the one from the guard module, and only called.
      [
        "async () => 1);",
        "async () => refuse('not_found'));",
        /does not import refuse from src\/server/,
      ],
      [zod, 'import { refuse } from "./fake";', /does not import refuse from src\/server/],
      [
        zod,
        "const refuse = (code: string) => ({ ok: false, error: code });",
        /does not import refuse/,
      ],
      [
        guardImport,
        'import { guard, authorize as refuse } from "../guard";',
        /does not import refuse/,
      ],
      [guardImport, 'import { guard, type refuse } from "../guard";', /does not import refuse/],
      [
        guardImport,
        'import { guard, refuse } from "../guard";\nconst no = refuse;',
        /passes refuse around/,
      ],
      [
        guardImport,
        'import { guard, refuse } from "../guard";\nfunction f(refuse: unknown) { return refuse; }',
        /gives the name refuse to something else/,
      ],
      // authorize skips the Origin check: never in an action file.
      [
        guardImport,
        'import { guard, authorize } from "../guard";',
        /authorize, which is for GET route/,
      ],
      [
        guardImport,
        'import { guard, authorize as check } from "../guard";',
        /authorize, which is for GET/,
      ],
      [guardImport, 'import { guard, createAuthorize } from "../guard";', /createAuthorize/],
      // createGuard and other roads to the guard module.
      [guardImport, 'import { guard, createGuard } from "../guard";', /createGuard/],
      [guardImport, 'import { guard, createGuard as make } from "../guard";', /createGuard/],
      [zod, 'const g = await import("../guard");', /other than by a static import/],
      [zod, 'const g = require("@/server/guard");', /other than by a static import/],
      [zod, 'import g = require("../guard");', /other than by a static import/],
      // The database client, by any road.
      [zod, 'import { db } from "../db";', /imports the database client/],
      [zod, 'import { db } from "@/server/db";', /imports the database client/],
      [zod, 'import { db } from "./db";', /imports the database client/],
      [zod, 'import { db } from "../db.ts";', /imports the database client/],
      [
        zod,
        'import type { PrismaClient } from "@/generated/prisma/client";',
        /imports the database/,
      ],
      [zod, 'import "@/generated/prisma/client";', /imports the database client/],
      [zod, 'import { P } from "../../generated/prisma/client";', /imports the database client/],
      [zod, 'import { P } from "@prisma/client";', /imports the database client/],
      [zod, 'import { PrismaPg } from "@prisma/adapter-pg";', /imports the database client/],
      [zod, 'import { Client } from "pg";', /imports the database client/],
      [zod, 'import { adminRepo } from "../repositories/admin";', /imports the database client/],
      [zod, 'const { db } = await import("../db");', /imports the database client/],
      [zod, 'const { db } = require("../db");', /imports the database client/],
      [zod, 'import db = require("../db");', /imports the database client/],
      [zod, 'export { db } from "../db";', /imports the database client/],
      [zod, 'type Db = import("../db").Db;', /imports the database client/],
      // What the guard hands over is not imported (condition N2 on item A1).
      [zod, 'import { courseAccess } from "../course-access";', /a handler gets access and repos/],
      [zod, 'import { courseAccess } from "@/server/course-access";', /a handler gets access/],
      [zod, 'import { content } from "../content";', /a handler gets access and repos/],
      [zod, 'import { contentFingerprints } from "../fingerprints";', /a handler gets access/],
      [zod, 'import { usersRepo } from "../repositories/users";', /a handler gets access/],
      [
        zod,
        'import { lessonProgressRepo } from "@/server/repositories/lesson-progress";',
        /a handler gets access and repos/,
      ],
      [zod, 'const { courseAccess } = await import("../course-access");', /a handler gets access/],
      [zod, 'const where = "../db";\nconst m = await import(where);', /imports a computed path/],
      [zod, "const m = await import(`../${'db'}`);", /imports a computed path/],
    ];
    for (const [from, to, problem] of wrong) {
      expect(good, from).toContain(from);
      expect(problems(good.replace(from, to)).join("; "), to).toMatch(problem);
    }
    const none = good.split("\n").filter((line) => !/^export const|^  |^\);/.test(line));
    expect(problems(none.join("\n"))).toEqual(["exports no action"]);
  });

  it("the folder check: only .ts action files, and at least one", () => {
    const file = (name: string, source = good) => ({ name, source });
    expect(actionFolderProblems([file("lesson.ts"), file("quiz/submit.ts")])).toEqual([]);
    expect(actionFolderProblems([])).toEqual(["the folder has no action file"]);
    for (const name of ["form.tsx", "old.js", "helper.mjs", "types.d.ts", "README.md", "x.json"]) {
      expect(actionFolderProblems([file("lesson.ts"), file(name)]), name).toEqual([
        `${name}: only .ts action files may be in this folder`,
      ]);
    }
    expect(actionFolderProblems([file("notes.md")])).toHaveLength(2);
    // A test or a helper put there is checked as an action file, and fails.
    expect(
      actionFolderProblems([file("lesson.ts"), file("lesson.test.ts", 'import "vitest";')]),
    ).toEqual([
      'lesson.test.ts: does not start with "use server"',
      "lesson.test.ts: does not import guard from src/server/guard",
      "lesson.test.ts: exports no action",
    ]);
  });

  it("src/server/actions holds only guarded action files", () => {
    const files = sources(path.join(server, "actions"), /./);
    expect(files.map(({ name }) => name)).toContain("lesson.ts");
    expect(actionFolderProblems(files)).toEqual([]);
  });

  it('"use server" appears nowhere else in src, except in the three sign-in actions that predate the guard', () => {
    const counts: Record<string, number> = {};
    for (const { name, source } of sources(src)) {
      const count = countUseServer(name, source);
      if (count > 0 && !name.startsWith(path.join("server", "actions") + path.sep)) {
        counts[name.split(path.sep).join("/")] = count;
      }
    }
    // Sign out; the magic link and Google. A fourth inline action fails here: put it in
    // src/server/actions/, behind guard(). The path page's sign out is the home page's, moved
    // with the account block (plan item T2b); H1 replaces the home page and its copy goes.
    expect(counts).toEqual({
      "app/[locale]/page.tsx": 1,
      "app/[locale]/path/page.tsx": 1,
      "app/[locale]/sign-in/page.tsx": 2,
    });
    expect(sources(src).length).toBeGreaterThan(30);
    // The count itself: at the top, inside a function, in .tsx; not in comments or strings.
    expect(countUseServer("a.ts", '"use server";\nexport {};')).toBe(1);
    expect(countUseServer("a.tsx", "const f = async () => {\n  'use server';\n};\n")).toBe(1);
    expect(
      countUseServer(
        "a.tsx",
        'export default () => <form action={async () => { "use server"; }} />;',
      ),
    ).toBe(1);
    expect(
      countUseServer("a.ts", 'function a() { "use server"; }\nfunction b() { "use server"; }'),
    ).toBe(2);
    expect(countUseServer("a.ts", '// not a "use server" file\nconst s = "use server";')).toBe(0);
  });

  it("authorize is imported only by route.ts files under src/app, and only beside handlers that change nothing", () => {
    const route = "app/[locale]/courses/[courseId]/lessons/[n]/tests/route.ts";
    const get = [
      'import { authorize } from "@/server/guard";',
      'export const dynamic = "force-dynamic";',
      "export async function GET() {",
      "  const allowed = await authorize(options, {});",
      "  return Response.json(allowed.ok);",
      "}",
    ].join("\n");
    expect(guardImportProblems(route, get)).toEqual([]);
    expect(guardImportProblems("app/api/health/route.ts", get)).toEqual([]);
    expect(guardImportProblems(route, get.replace("GET()", "HEAD()"))).toEqual([]);
    // Importing nothing from the guard is fine anywhere; so are guard and refuse in an action.
    expect(
      guardImportProblems("app/[locale]/page.tsx", 'import { auth } from "@/server/auth";'),
    ).toEqual([]);
    expect(
      guardImportProblems("server/actions/lesson.ts", 'import { guard, refuse } from "../guard";'),
    ).toEqual([]);

    const wrong: [string, string, RegExp][] = [
      // Who may import authorize.
      ["app/[locale]/page.tsx", get, /only a route\.ts file under src\/app may import authorize/],
      ["app/[locale]/courses/route.tsx", get, /only a route\.ts file/],
      ["app/[locale]/courses/routes.ts", get, /only a route\.ts file/],
      ["server/actions/lesson.ts", get, /only a route\.ts file/],
      ["server/progress.ts", get.replace("@/server/guard", "./guard"), /only a route\.ts file/],
      ["components/lesson/route.ts", get, /only a route\.ts file/],
      ["middleware.ts", get, /only a route\.ts file/],
      [
        "app/x/page.tsx",
        'import { authorize as check } from "@/server/guard";',
        /only a route\.ts file/,
      ],
      [
        "app/x/page.tsx",
        'export { authorize } from "@/server/guard";',
        /only by a named, static import/,
      ],
      ["app/x/page.tsx", 'export * from "@/server/guard";', /only by a named, static import/],
      ["app/x/page.tsx", 'import * as g from "@/server/guard";', /only by a named, static import/],
      ["app/x/page.tsx", 'import g from "../../server/guard";', /only by a named, static import/],
      [
        "app/x/page.tsx",
        'const g = await import("@/server/guard");',
        /only by a named, static import/,
      ],
      ["app/x/page.tsx", 'const g = require("@/server/guard");', /only by a named, static import/],
      [route, 'const g = await import("@/server/guard");', /only by a named, static import/],
      // The injectable forms: for guard.ts and tests.
      [
        route,
        'import { createAuthorize } from "@/server/guard";',
        /createAuthorize is for guard\.ts and tests/,
      ],
      [
        route,
        'import { createGuard as make } from "@/server/guard";',
        /createGuard is for guard\.ts and tests/,
      ],
      [
        "server/progress.ts",
        'import { createGuard } from "./guard";',
        /createGuard is for guard\.ts and tests/,
      ],
      // authorize has no Origin check: not in a file that also changes something.
      [
        route,
        get + "\nexport async function POST() {}",
        /authorize must not sit beside a POST handler/,
      ],
      [
        route,
        get + "\nexport const DELETE = async () => new Response();",
        /beside a DELETE handler/,
      ],
      [route, get + "\nconst PUT = GET;\nexport { PUT };", /beside a PUT handler/],
      [route, get + "\nexport { GET as PATCH };", /beside a PATCH handler/],
      [route, get + '\nexport * from "./other";', /authorize must not sit beside a re-export/],
    ];
    for (const [name, source, problem] of wrong) {
      expect(guardImportProblems(name, source).join("; "), `${name}: ${source}`).toMatch(problem);
    }

    // The tree as it is: item A1's tests route is the first to use authorize.
    const files = sources(src).filter(({ name }) => !/\.test\.tsx?$/.test(name));
    expect(files.length).toBeGreaterThan(30);
    for (const { name, source } of files) {
      if (name === path.join("server", "guard.ts")) continue;
      expect(guardImportProblems(name.split(path.sep).join("/"), source), name).toEqual([]);
    }
  });

  it("a route handler that changes something does it inside guard, one that reads goes through authorize, and neither reaches the database, a repository or the content itself", () => {
    const post = [
      'import { guard, refuse } from "@/server/guard";',
      'import { json } from "@/server/http";',
      "const save = guard(options, async ({ repos }) => repos.lessonProgress.saveCode());",
      "export async function POST(request: Request) {",
      "  return json(200, await save(await request.json()));",
      "}",
    ].join("\n");
    const get = [
      'import { authorize } from "@/server/guard";',
      "export async function GET() {",
      "  return Response.json((await authorize(options, {})).ok);",
      "}",
    ].join("\n");
    const check = (source: string) => routeFileProblems("app/api/x/route.ts", source).join("; ");
    expect(check(post)).toBe("");
    expect(check(get)).toBe("");
    expect(check(get.replace("GET()", "HEAD()"))).toBe("");

    const wrong: [string, string, string, RegExp][] = [
      // A write that is not the guard's.
      [post, 'import { guard, refuse } from "@/server/guard";', "", /without guard\(\)/],
      [post, "guard(options,", "unguarded(options,", /without guard\(\)/],
      [post, "{ guard, refuse }", "{ type guard, refuse }", /without guard\(\)/],
      [post, "{ guard, refuse }", "{ createGuard as guard, refuse }", /without guard\(\)/],
      [post, '"@/server/guard"', '"./my/guard"', /imports a guard from \.\/my\/guard/],
      [post, "const save = guard(", "const wrap = guard; const save = wrap(", /without guard\(\)/],
      [post, "POST(", "DELETE(", /^$/],
      [post, "export async function POST", "export async function PUT", /^$/],
      // A read that is not authorized.
      [get, 'import { authorize } from "@/server/guard";', "", /without authorize\(\)/],
      [get, "await authorize(options, {})", "{ ok: true }", /without authorize\(\)/],
      [post, "}", "}\nexport async function GET() { return new Response(); }", /without authorize/],
      // No road of its own to rows or content.
      [
        post,
        'import { json } from "@/server/http";',
        'import { db } from "@/server/db";',
        /database client/,
      ],
      [
        post,
        'import { json } from "@/server/http";',
        'import { P } from "@/generated/prisma/client";',
        /database client/,
      ],
      [
        post,
        'import { json } from "@/server/http";',
        'import { usersRepo } from "@/server/repositories/users";',
        /a handler gets access and repos/,
      ],
      [
        get,
        "export async",
        'import { courseAccess } from "@/server/course-access";\nexport async',
        /a handler gets access/,
      ],
      [
        get,
        "export async",
        'import { content } from "@/server/content";\nexport async',
        /a handler gets access/,
      ],
      [get, "export async", "const m = await import(where);\nexport async", /computed path/],
      // Handlers this cannot see.
      [
        get,
        "export async function GET() {",
        "export const GET = async () => {",
        /must be declared as/,
      ],
      [
        post,
        "export async function POST(request: Request) {",
        "async function POST(request: Request) {",
        /exports no handler/,
      ],
      [post, "}", '}\nexport * from "./other";', /hides which handlers/],
      [post, "}", "}\nexport const { GET } = handlers;", /hides which handlers/],
    ];
    for (const [base, from, to, problem] of wrong) {
      expect(base, from).toContain(from);
      expect(check(base.replace(from, to)), to).toMatch(problem);
    }

    // The tree as it is. Open on purpose, and named here: Auth.js's own endpoints, the
    // liveness probe, the worker's fixed text (R1a), the probe's and the module its import
    // attempt aims at (R1b, development and test only); none returns a learner's data.
    const open = [
      "app/api/auth/[...nextauth]/route.ts",
      "app/api/health/route.ts",
      "app/dev-probe/module.mjs/route.ts",
      "app/runner/[version]/probe.mjs/route.ts",
      "app/runner/[version]/worker.mjs/route.ts",
    ];
    const routes = sources(src)
      .map(({ name, source }) => ({ name: name.split(path.sep).join("/"), source }))
      .filter(({ name }) => /(^|\/)route\.[cm]?[jt]sx?$/.test(name));
    expect(
      routes
        .map(({ name }) => name)
        .filter((name) => !open.includes(name))
        .sort(),
    ).toEqual([
      "app/api/courses/[courseId]/lessons/[n]/code/route.ts",
      "app/api/courses/[courseId]/lessons/[n]/run/route.ts",
      "app/api/courses/[courseId]/lessons/[n]/tests/route.ts",
      "app/api/courses/[courseId]/project/route.ts",
    ]);
    for (const name of open) expect(routes.map((route) => route.name)).toContain(name);
    // Nothing else lives under the lesson routes, and each file has its one method.
    const under = sources(path.join(src, "app", "api", "courses"), /./).map(({ name, source }) => [
      name.split(path.sep).join("/"),
      [...source.matchAll(/^export (?:async function|const|function|\{|\*) ?(\w*)/gm)].map(
        (m) => m[1],
      ),
    ]);
    expect(under).toEqual([
      ["[courseId]/lessons/[n]/code/route.ts", ["POST"]],
      ["[courseId]/lessons/[n]/run/route.ts", ["POST"]],
      ["[courseId]/lessons/[n]/tests/route.ts", ["dynamic", "GET"]],
      ["[courseId]/project/route.ts", ["POST"]],
    ]);
    for (const { name, source } of routes) {
      if (!open.includes(name)) expect(routeFileProblems(name, source), name).toEqual([]);
    }
  });

  it("the lesson handlers and their schemas: nothing thrown or built into an error, safeParse only, no redirect or notFound, and the schemas read no content (conditions 7 and 8 on item A1)", () => {
    // Every action file, read from the folder, so a new one cannot be left out (A2's review).
    const actionFiles = readdirSync(path.join(src, "server", "actions"))
      .filter((name) => /\.ts$/.test(name))
      .map((name) => `server/actions/${name}`)
      .sort();
    expect(actionFiles).toEqual(
      expect.arrayContaining([
        "server/actions/lesson.ts",
        "server/actions/quiz.ts",
        "server/actions/review.ts",
        "server/actions/run-on-server.ts",
      ]),
    );
    const handlers = [
      ...actionFiles,
      "app/api/courses/[courseId]/lessons/[n]/code/route.ts",
      "app/api/courses/[courseId]/lessons/[n]/tests/route.ts",
    ];
    const source = (name: string) => readFileSync(path.join(src, name), "utf8");
    const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    // The quiz's schema and grader too (QZ1): nothing a learner typed goes into an error.
    const helpers = [
      "server/lesson-input.ts",
      "server/quiz-input.ts",
      "server/quiz.ts",
      "server/review-input.ts",
      // The torch runner's stub (A2): it is handed a learner's code.
      "server/runner.ts",
    ];
    for (const name of [...handlers, ...helpers, "server/http.ts"]) {
      const code = withoutComments(source(name));
      // A handler's only "no" is refuse(); an error it made could carry input.
      expect(code, name).not.toMatch(/\bthrow\b|new \w*Error\b|console\./);
      // The guard validates with safeParse; a parse() here would throw the input's issues.
      expect(code, name).not.toMatch(/(?<!\bJSON)\.parse(Async)?\(/);
      expect(code, name).not.toMatch(
        /\b(redirect|permanentRedirect|notFound|forbidden|unauthorized)\(/,
      );
      expect(moduleSpecifiers(name, source(name)), name).not.toContain("next/navigation");
    }
    // JSON.parse is the one parse there is, in the reader that catches what it throws.
    const parses = (name: string) => withoutComments(source(name)).match(/\bparse\(/g) ?? [];
    expect([...handlers, ...helpers].flatMap(parses)).toEqual([]);
    expect(parses("server/http.ts")).toHaveLength(1);
    // The schemas know forms, not content: zod and the list of locales, nothing else.
    expect(moduleSpecifiers("lesson-input.ts", source("server/lesson-input.ts")).sort()).toEqual([
      "@/i18n/locales",
      "zod",
    ]);
    expect(moduleSpecifiers("quiz-input.ts", source("server/quiz-input.ts")).sort()).toEqual([
      "./lesson-input",
      "@/i18n/locales",
      "zod",
    ]);
    expect(moduleSpecifiers("review-input.ts", source("server/review-input.ts")).sort()).toEqual([
      "./lesson-input",
      "./quiz-input",
      "@/i18n/locales",
      "zod",
    ]);
    // The grader is pure: the content's types and the attempt's, nothing that reads anything.
    expect(moduleSpecifiers("quiz.ts", source("server/quiz.ts")).sort()).toEqual([
      "./repositories/quiz-attempts",
      "@/content/compiled",
    ]);
    expect(source("server/quiz.ts")).toMatch(/^import type .*\n^import type .*\n/m);
    // Every guarded endpoint names its course, so the access check is always made.
    for (const name of handlers) {
      const options = source(name).match(/\b(guard|authorize)\(/g)?.length ?? 0;
      expect(options, name).toBeGreaterThan(0);
      expect(source(name).match(/\bcourseId[,:]/g)?.length ?? 0, name).toBeGreaterThanOrEqual(
        options,
      );
    }
  });

  it("only the quiz and review are open on a locked course: who sets openWhenLocked (plan item T1, decision 0011 Q17)", () => {
    const production = sources(src)
      .map(({ name, source }) => ({ name: name.split(path.sep).join("/"), source }))
      // guard.ts declares the option and reads it.
      .filter(({ name }) => !/\.test\.tsx?$/.test(name) && name !== "server/guard.ts");
    const setters = production.filter(({ source }) => /\bopenWhenLocked\b/.test(source));
    expect(setters.map(({ name }) => name)).toEqual([
      "server/actions/quiz.ts",
      "server/actions/review.ts",
    ]);
    // These actions in each file, and each sets it once: the quiz's submit and the quiz
    // page's confirmation of its user (plan item QZ2a), and the review's answer.
    const actionsOf = (source: string) =>
      [...source.matchAll(/^export const (\w+) = guard\(/gm)].map((match) => match[1]);
    expect(setters.map(({ source }) => actionsOf(source))).toEqual([
      ["submitQuiz", "confirmQuizUser"],
      ["answerReview"],
    ]);
    for (const { name, source } of setters) {
      const calls = source.split(/=\s*guard\(/).slice(1);
      expect(calls, name).toHaveLength(actionsOf(source).length);
      for (const call of calls) {
        expect(call.match(/\bopenWhenLocked\s*:\s*true\b/g), name).toHaveLength(1);
      }
    }
    // Every other guarded endpoint asks the lock: the lesson actions and both lesson routes.
    for (const name of [
      "server/actions/lesson.ts",
      "app/api/courses/[courseId]/lessons/[n]/code/route.ts",
      "app/api/courses/[courseId]/lessons/[n]/run/route.ts",
      "app/api/courses/[courseId]/lessons/[n]/tests/route.ts",
    ]) {
      expect(readFileSync(path.join(src, name), "utf8"), name).not.toMatch(/openWhenLocked/);
    }
  });

  /**
   * `moduleSpecifiers` of a file, and its syntax tree, parsed once per file run: the tree is
   * scanned once, and a mutation that adds one file to it parses only that file. Keyed by the
   * name and the source, so that a file of the same name with other source is parsed anew.
   */
  const parsed = new Map<string, (string | null)[]>();
  const specifiersOf = (name: string, source: string) => {
    const key = `${name}\0${source}`;
    let found = parsed.get(key);
    if (!found) parsed.set(key, (found = moduleSpecifiers(name, source)));
    return found;
  };
  const trees = new Map<string, ts.SourceFile>();
  const treeOf = (name: string, source: string) => {
    const key = `${name}\0${source}`;
    let found = trees.get(key);
    if (!found)
      trees.set(key, (found = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true)));
    return found;
  };

  /**
   * The members of the object a repository returns: any line indented four spaces inside it
   * that is not a comment or a closing bracket, named, or listed as written when it cannot be.
   */
  const membersOf = (repo: string) => {
    const start = repo.search(/^ {2}return \{$/m);
    const body = repo.slice(start, start + repo.slice(start).search(/^ {2}\};?$/m));
    return body
      .split("\n")
      .slice(1)
      .filter((line) => /^ {4}\S/.test(line) && !/^ {4}(\/\/|\/\*|\*|[}\])])/.test(line))
      .map(
        (line) =>
          /^ {4}(?:(?:async|get|set|static)\s+)*\*?\s*([A-Za-z_$][\w$]*)\s*[<(:,=]/.exec(
            line,
          )?.[1] ?? line.trim(),
      );
  };

  it("every guarded handler in a file that touches lesson rows names the page's user tag (issue #166; security SF2, SF4 and SF6 on #171)", () => {
    // Every member of the object the repository returns is a write or a read, so a new write
    // cannot slip past unclassified. A member is any line indented four spaces inside that
    // object that is not a comment or a closing bracket: a method, async or not, generic or
    // not; a getter or setter; a property, an arrow function's included; a shorthand; any name,
    // `_` first included. A line it cannot name (a computed name) is listed as written, and
    // fails the list.
    const WRITES = ["markRead", "recordRun", "saveCode"];
    const READS = ["completedCounts", "forCourse", "forCourses", "get", "latest"];
    const repo = readFileSync(path.join(server, "repositories/lesson-progress.ts"), "utf8");
    expect(membersOf(repo).sort()).toEqual([...WRITES, ...READS].sort());
    // Mutations: each kind of new member is found, and so fails the list.
    for (const [member, name] of [
      ["eraseAll() {},", "eraseAll"],
      ["eraseAll: async () => {},", "eraseAll"],
      ["eraseAll: wipe,", "eraseAll"],
      ["eraseAll,", "eraseAll"],
      ["get eraseAll() {", "eraseAll"],
      ["async eraseAll<T>(value: T) {", "eraseAll"],
      ["_erase() {},", "_erase"],
      ['["erase" + "All"]() {},', '["erase" + "All"]() {},'],
    ]) {
      const added = repo.replace(/^ {4}async markRead\(/m, `    ${member}\n    async markRead(`);
      expect(membersOf(added), member).toContain(name);
    }

    // A file that names `lessonProgress` at all (directly, by an alias such as `const lessons
    // = repos.lessonProgress`, by destructuring, or with brackets as `["saveCode"]` on it)
    // must name `userTag` in every guard() call, unless it is listed here as read-only.
    // Not closed by a text rule, and left to review: a handler that hands `repos` to a helper
    // in another module, which writes there without naming `lessonProgress` in this file; a
    // repository name built at run time (`repos["lesson" + "Progress"]`); `guard` imported
    // under another name; `userTag:` only inside a string within the call; a repository
    // object whose members are not indented four spaces, or added by a spread or
    // `Object.assign`.
    const READ_ONLY: string[] = [];
    /** Each guard() call of the file: whether it names userTag. */
    const tagged = (source: string) =>
      source
        // Comments do not count: "made by guard()" in a comment is not a call.
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "")
        .split(/\bguard\(/)
        .slice(1)
        .map((call) => /\buserTag\s*:/.test(call));
    const production = sources(src)
      .map(({ name, source }) => ({ name: name.split(path.sep).join("/"), source }))
      .filter(({ name }) => !/\.test\.tsx?$/.test(name) && name !== "server/guard.ts")
      .filter(({ name }) => !name.startsWith("generated/"));
    const touching = production.filter(
      ({ source }) => /\blessonProgress\b/.test(source) && tagged(source).length > 0,
    );
    expect(touching.map(({ name }) => name).sort()).toEqual([
      "app/api/courses/[courseId]/lessons/[n]/code/route.ts",
      "app/api/courses/[courseId]/lessons/[n]/run/route.ts",
      "server/actions/lesson.ts",
    ]);
    for (const { name, source } of touching) {
      if (!READ_ONLY.includes(name)) expect(tagged(source), name).not.toContain(false);
    }
    // Mutations: the action without its userTag, and a new handler writing through an alias.
    const lesson = touching.find(({ name }) => name === "server/actions/lesson.ts")!.source;
    const without = lesson.replace(/\n\s*userTag: \(input\) => input\.user,/, "");
    expect(without).not.toBe(lesson);
    expect(tagged(without)).toContain(false);
    const aliased = `${lesson}\nexport const wipe = guard({ name: "wipe", schema, limit, courseId }, async ({ repos }) => {\n  const lessons = repos.lessonProgress;\n  return lessons["saveCode"]("c", 1, "", 0);\n});\n`;
    expect(tagged(aliased)).toContain(false);
  });

  it("every guarded or authorized handler in a file that touches quiz attempts, review rows or project checklists names the page's user tag (plan items QZ2a, RV1 and J1a; security's ruling of 2026-12-13, P1)", () => {
    // Every member of the three repositories is a write or a read (each read from its body: a
    // write creates, inserts, updates or deletes rows), so a new write cannot slip past.
    const REPOSITORIES = {
      "repositories/quiz-attempts.ts": {
        writes: ["createIfUnderLimit"],
        reads: ["latest", "latestPass", "passedCourseIds", "since"],
      },
      "repositories/review-items.ts": {
        writes: ["enqueue", "remove", "removeGone", "reschedule"],
        reads: ["courseIds", "due", "dueCount", "get", "reviewedSince"],
      },
      "repositories/projects.ts": { writes: ["save"], reads: ["get"] },
    };
    for (const [file, { writes, reads }] of Object.entries(REPOSITORIES)) {
      const repo = readFileSync(path.join(server, file), "utf8");
      expect(membersOf(repo).sort(), file).toEqual([...writes, ...reads].sort());
    }

    // Nothing is excepted: answerReview takes the tag since plan item RV1, which removed the
    // exemption security's ruling allowed until then (P1, P2). A route's authorize() is a
    // handler as guard() is (security, on #198).
    /**
     * Each guard() or authorize() call of a file, comments aside: the name it is given and
     * whether it names userTag.
     */
    const calls = (source: string) => {
      const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      const at = [...code.matchAll(/\b(guard|authorize)\(/g)].map((match) => match.index);
      return at.map((index, i) => ({
        name: /([A-Za-z_$][\w$]*)\s*=\s*$/.exec(code.slice(0, index))?.[1] ?? "(unnamed)",
        tagged: /\buserTag\s*:/.test(code.slice(index, at[i + 1])),
      }));
    };
    const untagged = (source: string) =>
      calls(source)
        .filter(({ tagged }) => !tagged)
        .map(({ name }) => name);
    const production = sources(src)
      .map(({ name, source }) => ({ name: name.split(path.sep).join("/"), source }))
      .filter(({ name }) => !/\.test\.tsx?$/.test(name) && name !== "server/guard.ts");
    const touching = production.filter(
      ({ source }) =>
        /\b(quizAttempts|reviewItems|projects)\b/.test(source) && calls(source).length > 0,
    );
    expect(touching.map(({ name }) => name).sort()).toEqual([
      "app/api/courses/[courseId]/project/route.ts",
      "server/actions/quiz.ts",
      "server/actions/review.ts",
    ]);
    for (const { name, source } of touching) expect(untagged(source), name).toEqual([]);
    expect(touching.flatMap(({ source }) => calls(source))).toEqual([
      { name: "saveProject", tagged: true },
      { name: "submitQuiz", tagged: true },
      { name: "confirmQuizUser", tagged: true },
      { name: "answerReview", tagged: true },
    ]);

    // Whether a specifier names the file of `action`; null, a computed path, could be any.
    const actionsFile = (file: string, specifier: string | null, action: string) =>
      specifier === null ||
      new RegExp(`(^|/)actions/${action}(\\.[cm]?[jt]sx?)?$`).test(
        specifier.startsWith(".")
          ? path.posix.join(path.posix.dirname(`src/${file}`), specifier)
          : specifier,
      );
    // A computed path could be anything, so it counts as reaching, but for the one file whose
    // only computed import is its own messages: next-intl's request config.
    const MESSAGES = "await import(`../../messages/${locale}.json`)";
    const computedOk = ({ name, source }: { name: string; source: string }) =>
      name === "i18n/request.ts" &&
      source.split(MESSAGES).length === 2 &&
      specifiersOf(name, source).filter((specifier) => specifier === null).length === 1;

    // Mutations: submitQuiz or answerReview without its tag; a new untagged handler, made by
    // guard() or by authorize().
    const quiz = touching.find(({ name }) => name === "server/actions/quiz.ts")!.source;
    const without = quiz.replace(
      /\n\s*\/\/ A page rendered for another user[^\n]*\n\s*userTag: \(input\) => input\.user,/,
      "",
    );
    expect(without).not.toBe(quiz);
    expect(untagged(without)).toEqual(["submitQuiz"]);
    const added = `${quiz}\nexport const wipe = guard({ name: "wipe", schema, limit, courseId }, async ({ repos }) => repos.reviewItems.remove("w01-a#0"));\n`;
    expect(untagged(added)).toEqual(["wipe"]);
    const review = touching.find(({ name }) => name === "server/actions/review.ts")!.source;
    const unreviewed = review.replace(
      /\n\s*\/\/ A page rendered for another user[^\n]*\n\s*userTag: \(input\) => input\.user,/,
      "",
    );
    expect(unreviewed).not.toBe(review);
    expect(untagged(unreviewed)).toEqual(["answerReview"]);
    const project = touching.find(
      ({ name }) => name === "app/api/courses/[courseId]/project/route.ts",
    )!.source;
    const unprojected = project.replace(
      /\n\s*\/\/ A page rendered for another user[^\n]*\n\s*userTag: \(input\) => input\.user,/,
      "",
    );
    expect(unprojected).not.toBe(project);
    expect(untagged(unprojected)).toEqual(["saveProject"]);
    const viaAlias = `${review}\nexport const wipe = guard({ name: "wipe", schema, limit, courseId }, async ({ repos }) => {\n  const { projects } = repos;\n  return projects.save("c", []);\n});\n`;
    expect(untagged(viaAlias)).toEqual(["wipe"]);
    const authorized = `${review}\nexport async function GET() {\n  const allowed = await authorize(options, {});\n  return allowed.ok ? allowed.context.repos.reviewItems.due(new Date()) : null;\n}\n`;
    expect(untagged(authorized)).toEqual(["(unnamed)"]);
    expect(
      untagged(
        authorized.replace(
          "authorize(options, {})",
          "authorize({ ...options, userTag: (input) => input.user }, {})",
        ),
      ),
    ).toEqual([]);

    // N3: no file of src but the quiz action's own names confirmQuizUser or can reach it,
    // until the page that confirms its user is built (removed by QZ2c, which tests the real
    // answer). Inside src/server too, where a renamed re-export would pass it on (security and
    // the reviewer, on #198); there only code counts, since an input schema's comment names it.
    const others = [
      ...production,
      { name: "server/guard.ts", source: readFileSync(path.join(server, "guard.ts"), "utf8") },
    ].filter(({ name }) => name !== "server/actions/quiz.ts");
    const reachesConfirm = (files: typeof others) =>
      files
        .filter(({ name, source }) => {
          const inside = name.startsWith("server/");
          if (!inside && /\bconfirmQuizUser\b/.test(source)) return true;
          const file = treeOf(name, source);
          let found = false;
          const visit = (node: ts.Node) => {
            if (
              inside &&
              (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) &&
              /\bconfirmQuizUser\b/.test(node.text)
            )
              found = true;
            const declaration =
              ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node : undefined;
            const specifier =
              declaration?.moduleSpecifier && ts.isStringLiteral(declaration.moduleSpecifier)
                ? declaration.moduleSpecifier.text
                : undefined;
            if (declaration && specifier !== undefined && actionsFile(name, specifier, "quiz")) {
              // Only named imports of other actions: no namespace, no `export *`.
              const bindings = ts.isImportDeclaration(declaration)
                ? declaration.importClause?.namedBindings
                : declaration.exportClause;
              if (!bindings || ts.isNamespaceImport(bindings) || ts.isNamespaceExport(bindings))
                found = true;
            } else if (
              ts.isCallExpression(node) &&
              (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
                (ts.isIdentifier(node.expression) && node.expression.text === "require"))
            ) {
              const [first] = node.arguments;
              if (!first || !ts.isStringLiteral(first)) {
                if (!computedOk({ name, source })) found = true;
              } else if (actionsFile(name, first.text, "quiz")) found = true;
            }
            ts.forEachChild(node, visit);
          };
          visit(file);
          return found;
        })
        .map(({ name }) => name);
    expect(reachesConfirm(others)).toEqual([]);
    for (const source of [
      'import { confirmQuizUser } from "@/server/actions/quiz";',
      'import { submitQuiz as s, confirmQuizUser as c } from "../../server/actions/quiz";',
      'import * as quiz from "@/server/actions/quiz";',
      'export * from "@/server/actions/quiz";',
      'export const q = () => import("@/server/actions/quiz");',
      "export const q = (m: string) => import(`@/server/actions/${m}`);",
    ]) {
      expect(reachesConfirm([{ name: "app/[locale]/q/page.tsx", source }]), source).toEqual([
        "app/[locale]/q/page.tsx",
      ]);
    }
    expect(
      reachesConfirm([
        {
          name: "app/[locale]/q/page.tsx",
          source: 'import { submitQuiz } from "@/server/actions/quiz";',
        },
      ]),
    ).toEqual([]);
    // Inside src/server, among the tree: a renamed re-export, a namespace one, `export *`, a
    // dynamic import, and the same in a file the tree has (quiz-input.ts, whose comment alone
    // names it). The tree is parsed already, so each case parses only its own file.
    const quizInput = readFileSync(path.join(server, "quiz-input.ts"), "utf8");
    for (const [name, text] of [
      ["server/review-page.ts", 'export { confirmQuizUser as confirm } from "./actions/quiz";'],
      [
        "server/review-page.ts",
        'import { confirmQuizUser as c } from "./actions/quiz";\nexport const x = c;',
      ],
      ["server/actions/index.ts", 'export * from "./quiz";'],
      ["server/actions/index.ts", 'export * as quiz from "./quiz";'],
      ["server/x/q.ts", 'export const q = () => import("../actions/quiz");'],
      [
        "server/quiz-input.ts",
        `${quizInput}\nexport { confirmQuizUser as c } from "./actions/quiz";`,
      ],
    ] as const) {
      expect(reachesConfirm([...others, { name, source: text }]), text).toEqual([name]);
    }
    // Controls: the same names with harmless source reach nothing (the parse cache is keyed
    // by the source too); a named import of the other action, and a comment, are not a reach.
    for (const [name, text] of [
      [
        "server/review-page.ts",
        'import { submitQuiz } from "./actions/quiz";\nexport const s = submitQuiz;',
      ],
      ["server/review-page.ts", "// confirmQuizUser is the quiz page's.\nexport const x = 1;"],
      ["server/actions/index.ts", 'export { submitQuiz } from "./quiz";'],
      ["server/quiz-input.ts", quizInput],
    ] as const) {
      expect(reachesConfirm([...others, { name, source: text }]), text).toEqual([]);
    }
  });

  it("only these modules import the database client, and none passes it on (condition N1 on item A1)", () => {
    const files = sources(src)
      .map(({ name, source }) => ({ name: name.split(path.sep).join("/"), source }))
      .filter(({ name }) => !/\.test\.tsx?$/.test(name) && name !== "server/db.ts");
    const reaches = (source: string) =>
      moduleSpecifiers("x.tsx", source).some(
        (specifier) => specifier !== null && /(^|\/)db(\.[cm]?[jt]sx?)?$/.test(specifier),
      );
    // The session adapter, the access layer and the guard; the home page, which predates
    // the guard and reads the signed-in user's own row through usersRepo; and the account
    // block's plan, read for the session's user only (plan item T2a, reviews of #161).
    expect(
      files
        .filter(({ source }) => reaches(source))
        .map(({ name }) => name)
        .sort(),
    ).toEqual([
      "app/[locale]/page.tsx",
      "server/account.ts",
      "server/auth.ts",
      "server/course-access.ts",
      "server/guard.ts",
    ]);
    // A re-export would let a file reach the client through a module that is allowed to.
    const passesOn =
      /export\s*(\*|\{[^}]*\})\s*from\s*"[^"]*(^|\/)db(\.[cm]?[jt]sx?)?"|export\s*\{[^}]*\bdb\b[^}]*\}|export\s+(const|let|var)\s+db\b/;
    expect(files.filter(({ source }) => passesOn.test(source)).map(({ name }) => name)).toEqual([]);
    for (const leak of [
      'export { db } from "./db";',
      'export * from "./db";',
      "export { db };",
      "export const db = client;",
    ]) {
      expect(passesOn.test(leak), leak).toBe(true);
    }
    expect(
      passesOn.test('import { db } from "./db";\nexport const guard = createGuard(defaults);'),
    ).toBe(false);
  });

  it('guard.ts is not a "use server" file: its exports must not become endpoints', () => {
    const source = readFileSync(path.join(server, "guard.ts"), "utf8");
    expect(countUseServer("guard.ts", source)).toBe(0);
    expect(source).toMatch(/^import "server-only";$/m);
    expect(source).toMatch(/^export const guard = createGuard\(defaults\);$/m);
    expect(source).toMatch(/^export const authorize = createAuthorize\(defaults\);$/m);
  });

  it("nothing under src/server can run code from text or start a process", () => {
    const files = sources(server);
    expect(files.length).toBeGreaterThan(10);
    for (const { name, source } of files) {
      expect(bannedApis(name, source), `src/server/${name}`).toEqual([]);
    }
    // The check itself.
    const found = (source: string) => bannedApis("probe.ts", source);
    expect(found("const x = eval (code);")).toEqual(["eval"]);
    expect(found("(0, eval)(code);")).toEqual(["eval"]);
    expect(found("globalThis.eval(code);")).toEqual(["eval"]);
    expect(found("const run = eval;")).toEqual(["eval"]);
    expect(found("new  Function('return 1')")).toEqual(["Function"]);
    expect(found("Function('return 1')()")).toEqual(["Function"]);
    expect(found("const F = Function;")).toEqual(["Function"]);
    expect(found("(() => {}).constructor('return 1')()")).toEqual(["a constructor called by name"]);
    expect(found('import vm from "node:vm";')).toEqual(["the node:vm module"]);
    expect(found("require('vm')")).toEqual(["the vm module"]);
    expect(found('import { spawn } from "node:child_process";')).toEqual([
      "the node:child_process module",
    ]);
    expect(found('await import("child_process")')).toEqual(["the child_process module"]);
    expect(found('import { Worker } from "node:worker_threads";')).toEqual([
      "the node:worker_threads module",
    ]);
    expect(found('import { createRequire } from "node:module";')).toEqual([
      "createRequire",
      "the node:module module",
    ]);
    expect(found("await import(`node:${name}`);")).toEqual(["a computed import path"]);
    expect(found("require(name);")).toEqual(["a computed import path"]);
    expect(found('await import("data:text/javascript,1");')).toEqual(["an import from a URL"]);
    expect(found("process.binding('spawn_sync');")).toEqual(["process.binding"]);
    // Not hits: a type, a word that contains one, a comment, a string.
    expect(found("const retrieval = medieval(functions);")).toEqual([]);
    expect(found("type F = Function; const f: Function = () => 1;")).toEqual([]);
    expect(found('// eval(x) and new Function\nconst s = "eval(x)";')).toEqual([]);
  });

  it("nothing under src/server or src/app imports Pyodide or the content scripts: learner code never runs on the server", () => {
    const hits = (name: string, source: string) =>
      moduleSpecifiers(name, source).filter(
        (specifier) =>
          specifier === null || /^pyodide($|\/)|(^|\/)scripts\/content($|\/)/.test(specifier),
      );
    const files = [...sources(server), ...sources(path.join(src, "app"))];
    expect(files.length).toBeGreaterThan(20);
    for (const { name, source } of files) expect(hits(name, source), name).toEqual([]);
    // The check itself.
    expect(hits("a.ts", 'import { loadPyodide } from "pyodide";')).toEqual(["pyodide"]);
    expect(hits("a.ts", 'const p = await import("pyodide/pyodide.mjs");')).toEqual([
      "pyodide/pyodide.mjs",
    ]);
    expect(hits("a.ts", 'import { run } from "../../scripts/content/execute";')).toEqual([
      "../../scripts/content/execute",
    ]);
    expect(hits("a.ts", 'export * from "@/../scripts/content";')).toEqual(["@/../scripts/content"]);
    expect(hits("a.ts", "await import(where);")).toEqual([null]);
    expect(hits("a.ts", 'import { content } from "./content";\nimport "pyodide-like";')).toEqual(
      [],
    );
  });

  it("recordRun is the run route only: no server action names it, and the hidden tests are asked for only by the tests route and the run route (the architect's ruling of 2026-12-02)", () => {
    const production = sources(src)
      .map(({ name, source }) => ({ name: name.split(path.sep).join("/"), source }))
      .filter(({ name }) => !/\.test\.tsx?$/.test(name));
    const serverFiles = production.filter(({ source }) => /^\s*["']use server["']/m.test(source));
    expect(serverFiles.length).toBeGreaterThan(0);
    expect(serverFiles.filter(({ source }) => /\brecordRun\b/.test(source))).toEqual([]);
    expect(
      production
        .filter(({ source }) => /\.getTests\(/.test(source))
        .map(({ name }) => name)
        .sort(),
    ).toEqual([
      "app/api/courses/[courseId]/lessons/[n]/run/route.ts",
      "app/api/courses/[courseId]/lessons/[n]/tests/route.ts",
    ]);
  });

  it("no client component reaches src/server through any chain of imports in src (security S1 on #131)", () => {
    /** The files a file imports inside src, resolved; packages are left out. */
    const resolve = (from: string, specifier: string, exists: (name: string) => boolean) => {
      const base = specifier.startsWith("@/")
        ? specifier.slice(2)
        : specifier.startsWith(".")
          ? path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier))
          : null;
      if (base === null) return null;
      const candidates = [base, ...["ts", "tsx"].map((ext) => `${base}.${ext}`)];
      candidates.push(`${base}/index.ts`, `${base}/index.tsx`);
      return candidates.find(exists) ?? null;
    };
    /**
     * Every file a client component reaches, with the chain that reached it, and every chain
     * that ends in an import whose target cannot be read (`import(name)`): it could be anything.
     */
    const reached = (files: Map<string, string>) => {
      const chains = new Map<string, string[]>();
      const computed: string[] = [];
      const roots = [...files].filter(([, source]) => /^\s*["']use client["'];?/m.test(source));
      const queue = roots.map(([name]) => [name]);
      while (queue.length > 0) {
        const chain = queue.shift()!;
        const name = chain.at(-1)!;
        if (chains.has(name)) continue;
        chains.set(name, chain);
        for (const specifier of moduleSpecifiers(name, files.get(name) ?? "")) {
          if (specifier === null) {
            computed.push([...chain, "(computed import)"].join(" -> "));
            continue;
          }
          const next = resolve(name, specifier, (candidate) => files.has(candidate));
          if (next && !chains.has(next)) queue.push([...chain, next]);
        }
      }
      return { roots: roots.length, chains, computed };
    };
    const intoServer = (files: Map<string, string>) => {
      const { chains, computed } = reached(files);
      return [
        ...[...chains.entries()]
          .filter(([name]) => name.startsWith("server/"))
          .map(([, chain]) => chain.join(" -> ")),
        ...computed,
      ];
    };

    const tree = new Map(
      sources(src)
        .filter(({ name }) => !/\.test\.tsx?$/.test(name))
        .map(({ name, source }) => [name.split(path.sep).join("/"), source] as const),
    );
    const { roots, chains } = reached(tree);
    expect(roots).toBeGreaterThan(3);
    expect(chains.has("components/lesson/lesson-workspace.tsx")).toBe(true);
    expect(chains.has("runner/client.ts")).toBe(true);
    expect(intoServer(tree)).toEqual([]);
    // The check itself: a server module two steps away is found, by either spelling.
    for (const spelling of ['"@/server/guard"', '"../server/guard"']) {
      const fake = new Map([
        ["components/a.tsx", '"use client";\nimport { b } from "@/lib/b";'],
        ["lib/b.ts", `import { guard } from ${spelling};`],
        ["server/guard.ts", "export const guard = 1;"],
      ]);
      expect(intoServer(fake), spelling).toEqual([
        "components/a.tsx -> lib/b.ts -> server/guard.ts",
      ]);
    }
    // A computed import anywhere on a chain is an offender: its target cannot be checked.
    const computed = new Map([
      ["components/a.tsx", '"use client";\nimport { b } from "@/lib/b";'],
      ["lib/b.ts", 'const name = "@/server/guard";\nexport const b = () => import(name);'],
      ["server/guard.ts", "export const guard = 1;"],
    ]);
    expect(intoServer(computed)).toEqual(["components/a.tsx -> lib/b.ts -> (computed import)"]);
  });

  it("no client component imports anything from src/server; the page hands it the actions (L1, security condition 9)", () => {
    const fromServer = (specifier: string | null) =>
      specifier === null || /^@\/server(\/|$)|(^|\/)server(\/|$)/.test(specifier);
    const clients = sources(src).filter(({ source }) => /^\s*["']use client["'];?/m.test(source));
    expect(clients.map(({ name }) => name)).toContain(
      path.join("components", "lesson", "lesson-workspace.tsx"),
    );
    const offenders = clients.filter(({ name, source }) =>
      moduleSpecifiers(name, source).some(fromServer),
    );
    expect(offenders.map(({ name }) => name)).toEqual([]);
    // The check itself: each of these would be found.
    for (const line of [
      'import { recordRun } from "@/server/actions/lesson";',
      'import type { Result } from "@/server/guard";',
      'import { x } from "../../server/guard";',
      'const m = await import("@/server/actions/lesson");',
    ]) {
      expect(moduleSpecifiers("x.tsx", line).some(fromServer), line).toBe(true);
    }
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
    const track = run("enroll", "someone@example.test", "no-such-track", "--by", "Owner");
    expect(track.status).toBe(1);
    expect(track.stderr).toContain('course-access: there is no track "no-such-track"');
    expect(track.stdout).not.toContain("Database:");
  }, 60_000);

  it("refuses to run without a usable --by: exit 1, the option named, no database opened", () => {
    const grant = ["admin", "someone@example.test"];
    const cases: [string, string[], string][] = [
      ["no --by", grant, "--by <name> is required"],
      [
        "no --by, enrolment",
        ["enroll", "someone@example.test", "frontier"],
        "--by <name> is required",
      ],
      ["--by without a name", [...grant, "--by"], "--by needs a name"],
      ["an empty name", [...grant, "--by", ""], "--by needs a name"],
      ["101 characters", [...grant, "--by", "x".repeat(101)], "--by takes a name of at most 100"],
      ["a line break", [...grant, "--by", "two\nlines"], "--by takes a name on one line"],
      ["a control character", [...grant, "--by", "bell\u0007"], "--by takes a name on one line"],
      ["a format character", [...grant, "--by", "over\u202eride"], "--by takes a name without"],
      ["a zero-width space", [...grant, "--by", "zero\u200bwidth"], "--by takes a name without"],
      ["no letter or digit", [...grant, "--by", "..."], "--by takes a name with at least one"],
      ["an address", [...grant, "--by", "someone@example.test"], "--by takes a name, not an email"],
    ];
    for (const [label, args, message] of cases) {
      const result = run(...args);
      expect(result.status, label).toBe(1);
      expect(result.stderr, label).toContain(`course-access: ${message}`);
      // The database is named before anything is changed; it was never opened.
      expect(result.stdout, label).not.toContain("Database:");
      expect(result.stdout, label).not.toContain("Recorded in access_grants");
    }
  }, 240_000);
});

describe("access_grants rows are kept: nothing updates or deletes one (decision 0013, item 4)", () => {
  const read = (...parts: string[]) => readFileSync(path.join(root, ...parts), "utf8");
  // Comments are removed and strings are kept: a `//` inside a string (an address, say)
  // does not hide the rest of its line.
  const code = (text: string) =>
    text.replace(
      /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
      (_match, text?: string) => text ?? "",
    );
  const tsFiles = (folder: string) =>
    (readdirSync(path.join(root, folder), { recursive: true }) as string[])
      .filter((name) => /\.(ts|tsx|mts|mjs|js)$/.test(name) && !name.startsWith("generated"))
      .map((name) => path.join(folder, name))
      // A route's folder can be named like a file (`worker.js/route.ts`).
      .filter((name) => statSync(path.join(root, name)).isFile());
  // SQL that removes or changes rows of the table, or the table itself.
  // The table by any spelling: bare or quoted, with or without a schema.
  const table = String.raw`(?<![\w"])(?:"?\w+"?\s*\.\s*)?"?access_grants\b`;
  // SQL that removes or changes rows of the table, or the table itself. TRUNCATE and DROP
  // TABLE take a list, so the table may stand anywhere in it.
  const destructive = new RegExp(
    String.raw`\b(?:(?:UPDATE|DELETE\s+FROM)\s+(?:ONLY\s+)?` +
      String.raw`|ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?` +
      String.raw`|(?:TRUNCATE|DROP\s+TABLE)\b[\w".,\s]*?)${table}`,
    "i",
  );

  it("the operator repository only ever creates a row, and has no raw SQL", () => {
    const admin = code(read("src/server/repositories/admin.ts"));
    // The client's accessor appears twice: in the type of the transaction, and in the one call.
    expect(admin.match(/[\w.[\]"']*accessGrant[\w.[\]"'(]*/gi)).toEqual([
      '"accessGrant"',
      "tx.accessGrant.create(",
    ]);
    expect(admin).not.toMatch(/\$(executeRaw|queryRaw)|\bsql`|access_grants/i);
    // What it exports can grant, and nothing else (the same list at run time is in
    // tests/course-access.test.ts).
    expect(admin.match(/^export (?!type )[^\n]*/gm)).toEqual([
      "export function adminRepo(db: Db) {",
    ]);
  });

  it("no other code in src or scripts reaches the table", () => {
    const reaching = [...tsFiles("src"), ...tsFiles("scripts")].filter((name) => {
      const text = code(read(name));
      return /accessGrant/i.test(text) || destructive.test(text);
    });
    expect(reaching).toEqual(["src/server/repositories/admin.ts"]);
  });

  it("the pattern that finds such SQL, and the comment stripper, see what they should", () => {
    for (const sql of [
      'DELETE FROM "access_grants" WHERE true',
      "delete from only access_grants",
      "DELETE FROM public.access_grants",
      'DELETE FROM "public"."access_grants"',
      "update access_grants set changed = false",
      'UPDATE ONLY "public".access_grants SET changed = false',
      "TRUNCATE TABLE access_grants",
      "TRUNCATE access_grants",
      "TRUNCATE TABLE ONLY public.access_grants RESTART IDENTITY",
      'TRUNCATE "users", "access_grants" CASCADE',
      "truncate users,\n  enrollments,\n  public.access_grants",
      'DROP TABLE IF EXISTS "access_grants"',
      "DROP TABLE access_grants",
      'DROP TABLE IF EXISTS "rate_limits", "public"."access_grants" CASCADE',
      'ALTER TABLE "access_grants" DROP COLUMN "command"',
      "ALTER TABLE IF EXISTS ONLY public.access_grants RENAME TO old_grants",
    ]) {
      expect(destructive.test(sql), sql).toBe(true);
    }
    for (const sql of [
      'SELECT created_at FROM "access_grants"',
      'INSERT INTO "access_grants" ("id") VALUES (\'x\')',
      'CREATE INDEX "i" ON "access_grants"("subject_user_id")',
      'DROP TABLE IF EXISTS "rate_limits"; SELECT 1 FROM access_grants',
      "TRUNCATE users; SELECT 1 FROM access_grants",
      "DROP TABLE my_access_grants",
      "DELETE FROM access_grants_archive",
      'UPDATE "users" SET "role" = \'admin\' WHERE "id" IN (SELECT subject_user_id FROM access_grants)',
      "FOREIGN KEY (subject_user_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE",
      "Recorded in access_grants: granted by",
    ]) {
      expect(destructive.test(sql), sql).toBe(false);
    }
    const kept = code(
      [
        'const url = "postgresql://host/name"; await run("DELETE FROM access_grants");',
        "const other = 'https://example.test'; drop(`TRUNCATE access_grants`); // gone",
        "/* gone: DROP TABLE access_grants */ const x = 1; // gone: accessGrant.deleteMany",
      ].join("\n"),
    );
    expect(kept).toContain('"postgresql://host/name"; await run("DELETE FROM access_grants");');
    expect(kept).toContain("'https://example.test'; drop(`TRUNCATE access_grants`);");
    expect(kept).toContain("const x = 1;");
    expect(kept).not.toMatch(/gone|DROP TABLE|deleteMany/);
  });

  it("no migration changes or removes rows: only the one that created the table alters it, and only its rollback drops it", () => {
    const folder = path.join("prisma", "migrations");
    const hits = readdirSync(path.join(root, folder), { withFileTypes: true })
      .filter((entry: Dirent) => entry.isDirectory())
      .flatMap((entry) =>
        ["migration.sql", "down.sql"]
          .filter((file) => existsSync(path.join(root, folder, entry.name, file)))
          .filter((file) =>
            destructive.test(read(folder, entry.name, file).replace(/--[^\n]*/g, "")),
          )
          .map((file) => `${entry.name.replace(/^\d+_/, "")}/${file}`),
      );
    // migration.sql: ALTER TABLE adds the constraints to the new, empty table.
    expect(hits.sort()).toEqual(["access_grants/down.sql", "access_grants/migration.sql"]);
    const up = read(folder, "20261121211142_access_grants", "migration.sql");
    // No statement of it starts with one of these, and its ALTER TABLE lines only add.
    expect(up).not.toMatch(/^\s*(UPDATE|DELETE|TRUNCATE|DROP)\b/im);
    expect(up.match(/^ALTER TABLE "access_grants" (\w+)/gm)).toEqual(
      Array.from({ length: 4 }, () => 'ALTER TABLE "access_grants" ADD'),
    );
  });
});

describe("the browser's Sentry SDK is loaded late, only through src/lib/sentry-sdk.ts (#134)", () => {
  type Use = { specifier: string; kind: "type" | "static" | "dynamic" };
  /** Every module a file names, and how: for types only, statically, or by import(). */
  function uses(name: string, text: string): Use[] {
    const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
    const found: Use[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const clause = node.importClause;
        const named = clause?.namedBindings;
        const typeOnly =
          !!clause &&
          (clause.isTypeOnly ||
            (!clause.name &&
              !!named &&
              ts.isNamedImports(named) &&
              named.elements.length > 0 &&
              named.elements.every((element) => element.isTypeOnly)));
        found.push({ specifier: node.moduleSpecifier.text, kind: typeOnly ? "type" : "static" });
      } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
        const specifier = (node.moduleSpecifier as ts.StringLiteral).text;
        found.push({ specifier, kind: node.isTypeOnly ? "type" : "static" });
      } else if (ts.isImportTypeNode(node)) {
        const literal = (node.argument as ts.LiteralTypeNode).literal as ts.StringLiteral;
        found.push({ specifier: literal.text, kind: "type" });
      } else if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        found.push({ specifier: node.arguments[0].text, kind: "dynamic" });
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    return found;
  }

  const SDK = /^@sentry\//;
  const WRAPPER = /(^|\/)sentry-sdk(\.ts)?$/;
  // Server code and the two files that are the SDK's way in; everything else: types only.
  const mayImportSdk = (name: string) =>
    /^server\//.test(name) || name === "instrumentation.ts" || name === "lib/sentry-sdk.ts";

  /** What is wrong with one file of src/, in words. */
  function problems(name: string, text: string): string[] {
    return uses(name, text).flatMap(({ specifier, kind }) => {
      if (SDK.test(specifier) && kind !== "type" && !mayImportSdk(name)) {
        return [`${name} imports ${specifier} (${kind}): report through @/lib/sentry-client`];
      }
      if (WRAPPER.test(specifier) && kind !== "type") {
        if (name !== "instrumentation-client.ts") return [`${name} imports ${specifier}`];
        if (kind !== "dynamic") return [`${name} imports ${specifier} statically`];
      }
      return [];
    });
  }

  it("no file of src/ breaks it (tests aside)", () => {
    const src = path.join(root, "src");
    const files = (readdirSync(src, { recursive: true }) as string[])
      .map((name) => name.split(path.sep).join("/"))
      .filter((name) => /\.(ts|tsx)$/.test(name) && !/\.test\.ts$/.test(name))
      .filter((name) => !name.startsWith("generated/"));
    expect(files.length).toBeGreaterThan(80);
    const all = files.flatMap((name) => problems(name, readFileSync(path.join(src, name), "utf8")));
    expect(all).toEqual([]);
    // It does see what is there.
    const client = readFileSync(path.join(src, "instrumentation-client.ts"), "utf8");
    expect(uses("instrumentation-client.ts", client)).toContainEqual({
      specifier: "./lib/sentry-sdk",
      kind: "dynamic",
    });
  });

  it("the check itself", () => {
    const page = "app/[locale]/page.tsx";
    for (const code of [
      'import * as Sentry from "@sentry/nextjs";',
      'import { captureMessage } from "@sentry/nextjs";',
      'import { type init, captureMessage } from "@sentry/nextjs";',
      'export { captureMessage } from "@sentry/nextjs";',
      'const s = await import("@sentry/react");',
      'import { x } from "@/lib/sentry-sdk";',
      'const s = await import("@/lib/sentry-sdk");',
    ]) {
      expect(problems(page, code), code).toHaveLength(1);
    }
    expect(
      problems("instrumentation-client.ts", 'import { init } from "./lib/sentry-sdk";'),
    ).toHaveLength(1);
    // Allowed.
    for (const [name, code] of [
      [page, 'import type { init } from "@sentry/nextjs";'],
      [page, 'import { type init } from "@sentry/nextjs";'],
      [page, 'type S = typeof import("@sentry/nextjs");'],
      ["server/guard.ts", 'import * as Sentry from "@sentry/nextjs";'],
      ["instrumentation.ts", 'import * as Sentry from "@sentry/nextjs";'],
      ["lib/sentry-sdk.ts", 'export { init } from "@sentry/nextjs";'],
      ["instrumentation-client.ts", 'void import("./lib/sentry-sdk");'],
      ["instrumentation-client.ts", 'type S = typeof import("./lib/sentry-sdk");'],
    ]) {
      expect(problems(name!, code!), code).toEqual([]);
    }
  });
});
