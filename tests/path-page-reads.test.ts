import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The architect's ruling on #160, section 4 (plan item T2a): the path page reads the learner's
// tracks and progress through `courseAccess(userId).pathState()` only, which works out the
// open courses before it reads any row (tests/path-state.test.ts shows that order). A source
// rule, in the style of tests/course-pages-lock.test.ts: it reads the text, so it is a pin,
// not a proof. The page is T2b's; until it exists, the last test below holds its place.
const pathPage = path.join(__dirname, "..", "src", "app", "[locale]", "path", "page.tsx");

/** Modules a path page may not import: the store, fingerprints, the client, any repository but one. */
const FORBIDDEN_IMPORT =
  /from\s+["'](?:@\/server\/(?:content|fingerprints|db)|@\/generated\/prisma[^"']*|@prisma\/client|@\/server\/repositories\/(?!subscriptions["'])[^"']+)["']/;
/** The account block reads the plan as the home page does (ruling on #160, 8.2). */
const READERS = [".courseState(", ".lessonState(", ".getScreens(", ".getScreen(", ".getTests("];

function pathPageProblems(source: string): string[] {
  const problems: string[] = [];
  if (FORBIDDEN_IMPORT.test(source)) problems.push("imports a store, a client or a repository");
  if (/import\s*\(/.test(source)) problems.push("imports at run time");
  for (const reader of READERS) if (source.includes(reader)) problems.push(`calls ${reader}`);
  if (!source.includes(".pathState(")) problems.push("does not read pathState");
  return problems;
}

describe("the path page reads through courseAccess().pathState() only", () => {
  it("the rule notices each way of breaking it", () => {
    const ok = [
      'import { courseAccess } from "@/server/course-access";',
      'import { subscriptionsRepo } from "@/server/repositories/subscriptions";',
      "const state = await (await courseAccess(id)).pathState(locale);",
    ].join("\n");
    expect(pathPageProblems(ok)).toEqual([]);
    for (const bad of [
      'import { content } from "@/server/content";',
      'import { db } from "@/server/db";',
      'import { contentFingerprints } from "@/server/fingerprints";',
      'import { lessonProgressRepo } from "@/server/repositories/lesson-progress";',
      'import { quizAttemptsRepo } from "@/server/repositories/quiz-attempts";',
      "import { enrollmentsRepo } from '@/server/repositories/enrollments';",
      'import { PrismaClient } from "@/generated/prisma/client";',
      'const m = await import("@/server/db");',
      "access.courseState(id);",
      "access.lessonState(id, 1);",
      'access.getScreens("en", id);',
      'access.getScreen("en", id, 1);',
      'access.getTests("en", id, 1);',
    ]) {
      expect(pathPageProblems(`${ok}\n${bad}`), bad).not.toEqual([]);
    }
    expect(pathPageProblems('import { courseAccess } from "@/server/course-access";')).toEqual([
      "does not read pathState",
    ]);
  });

  it("the path page does not exist yet: T2b replaces this test with the rule applied to its file", () => {
    // When T2b adds src/app/[locale]/path/page.tsx it must change this test to
    // `expect(pathPageProblems(readFileSync(pathPage, "utf8"))).toEqual([])`.
    expect(existsSync(pathPage)).toBe(false);
  });
});
