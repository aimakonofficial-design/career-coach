import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  courseAccessKeys,
  memberReads,
  pathPageProblems,
  resolveSpecifier,
  routeFolders,
  sourceFiles,
} from "./helpers/page-reads";

// The architect's ruling on #160, section 4 (plan item T2a): the path page reads the learner's
// tracks and progress through `courseAccess(userId).pathState()` only, which works out the open
// courses before it reads any row (tests/path-state.test.ts shows that order), and the plan
// through `accountPlan` (src/server/account.ts). A rule on the syntax tree of every file under
// the path page's folder (reviews of #161): a pin, not a proof.
const root = path.resolve(__dirname, "..");
const localeDir = path.join(root, "src", "app", "[locale]");

/** The access layer's readers the path page may use; every other one is forbidden until classified. */
const ALLOWED_READERS = ["pathState"];
const forbiddenReads = courseAccessKeys().filter((key) => !ALLOWED_READERS.includes(key));

/** Every problem of every file of the path page found under `dir`, with the file's name. */
function problemsUnder(base: string, dir: string): string[] {
  return routeFolders(dir, "path").flatMap((folder) =>
    sourceFiles(folder).flatMap((full) => {
      const file = path.relative(base, full);
      const isPage = full === path.join(folder, "page.tsx");
      return pathPageProblems(file, readFileSync(full, "utf8"), { isPage, forbiddenReads }).map(
        (problem) => `${file}: ${problem}`,
      );
    }),
  );
}

const PAGE = "src/app/[locale]/path/page.tsx";
const ok = [
  'import { courseAccess } from "@/server/course-access";',
  'import { accountPlan } from "@/server/account";',
  'import { auth } from "@/server/auth";',
  "// import { db } from '@/server/db'; access.courseState(id)",
  "const text = \"access.lessonState(1) and import('@/server/content')\";",
  "const state = await (await courseAccess(id)).pathState(locale);",
  "const plan = await accountPlan(id);",
].join("\n");
const check = (source: string, file = PAGE, isPage = true) =>
  pathPageProblems(file, source, { isPage, forbiddenReads });

describe("the rule on the path page's files", () => {
  it("knows the access layer's readers, and allows pathState alone", () => {
    expect(forbiddenReads).toEqual(
      expect.arrayContaining(["getCourse", "courseState", "lessonState", "getScreens", "lockOf"]),
    );
    expect(forbiddenReads).not.toContain("pathState");
    expect(forbiddenReads.length).toBe(courseAccessKeys().length - 1);
  });

  it("passes a page that reads pathState and the plan; comments and strings do not count", () => {
    expect(check(ok)).toEqual([]);
  });

  it("notices every way of naming a forbidden module", () => {
    for (const bad of [
      'import { content } from "@/server/content";',
      'import { contentFingerprints } from "@/server/fingerprints.ts";',
      'import { db } from "@/server/db";',
      'import { db } from "../../../server/db";',
      'import { db } from "@/server/db/index";',
      'import { subscriptionsRepo } from "@/server/repositories/subscriptions";',
      'import * as repos from "@/server/repositories";',
      'import { lessonProgressRepo } from "../../../server/repositories/lesson-progress.ts";',
      'import type { PrismaClient } from "@/generated/prisma/client";',
      'import { PrismaClient } from "@prisma/client";',
      'export * from "@/server/content";',
      'export { db } from "@/server/db";',
      'const { db } = require("@/server/db");',
      'import db = require("@/server/db");',
      'const m = await import("@/server/repositories/quiz-attempts");',
      "const m = await import(name);",
    ]) {
      expect(check(`${ok}\n${bad}`), bad).not.toEqual([]);
    }
  });

  it("notices every way of reading a forbidden reader", () => {
    for (const bad of [
      "access.courseState(id);",
      "access?.lessonState?.(id, 1);",
      'access["getScreens"]("en", id);',
      "const { getScreen } = access;",
      "const { courseState: state } = access;",
      "access.getCourse(locale, id);",
      "await access.lockOf(id);",
    ]) {
      expect(check(`${ok}\n${bad}`), bad).not.toEqual([]);
    }
  });

  it("the page must read pathState; a local component need not", () => {
    expect(check('import { auth } from "@/server/auth";')).toEqual(["does not read pathState"]);
    expect(check("export const X = 1;", "src/app/[locale]/path/row.tsx", false)).toEqual([]);
  });

  it("resolves each spelling of a module to one name", () => {
    expect(resolveSpecifier(PAGE, "../../../server/db.ts")).toBe("src/server/db");
    expect(resolveSpecifier(PAGE, "@/server/db/index")).toBe("src/server/db");
    for (const odd of ["@/server/./db", "@/server//db", "@/server/x/../db"]) {
      expect(resolveSpecifier(PAGE, odd), odd).toBe("src/server/db");
    }
    expect(resolveSpecifier(PAGE, "./row")).toBe("src/app/[locale]/path/row");
    expect(resolveSpecifier(PAGE, "next/link")).toBe("next/link");
    expect(memberReads(PAGE, "/* a.courseState */ 'b.lessonState'").size).toBe(0);
  });
});

describe("the path page, wherever it is under src/app/[locale]", () => {
  it("is found exactly once (security R1 on #161), and every file of its folder keeps the rule", () => {
    expect(routeFolders(localeDir, "path")).toEqual([path.join(localeDir, "path")]);
    expect(sourceFiles(path.join(localeDir, "path")).length).toBeGreaterThan(0);
    expect(problemsUnder(root, localeDir)).toEqual([]);
  });

  it("control: the page is found in a route group, with its local files, and a bad one fails", () => {
    const base = mkdtempSync(path.join(tmpdir(), "path-page-"));
    try {
      const folder = path.join(base, "src", "app", "[locale]", "(app)", "path");
      mkdirSync(path.join(folder, "parts"), { recursive: true });
      writeFileSync(path.join(folder, "page.tsx"), ok);
      writeFileSync(path.join(folder, "parts", "row.tsx"), "export const Row = 1;\n");
      writeFileSync(
        path.join(base, "src", "app", "[locale]", "other.tsx"),
        "access.courseState(1)",
      );
      const dir = path.join(base, "src", "app", "[locale]");
      expect(routeFolders(dir, "path")).toEqual([folder]);
      expect(problemsUnder(base, dir)).toEqual([]);
      writeFileSync(path.join(folder, "parts", "row.tsx"), 'import { db } from "@/server/db";\n');
      expect(problemsUnder(base, dir)).toEqual([
        "src/app/[locale]/(app)/path/parts/row.tsx: imports src/server/db",
      ]);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
