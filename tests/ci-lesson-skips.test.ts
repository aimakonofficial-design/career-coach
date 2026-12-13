import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LESSON_SPECS } from "../playwright.config";
import { checkLessonReport, LESSON_PROJECTS, lessonProblems } from "../scripts/ci/lesson-skips";

// Plan item CI6 (the owner's answer of 2026-12-13, "A, add the new check"): after each lesson
// job, every test of every LESSON_SPECS file ran in that job's project, once, at its first
// and only attempt. Read against reports shaped as Playwright's JSON reporter writes them.

type Test = {
  projectName: string;
  status: string;
  expectedStatus: string;
  results: { status: string }[];
};
type Spec = { title: string; file: string; tests: Test[] };
type Suite = { title: string; file: string; specs: Spec[]; suites?: Suite[] };

const passed = (projectName: string): Test => ({
  projectName,
  status: "expected",
  expectedStatus: "passed",
  results: [{ status: "passed" }],
});

/**
 * A report of the lesson files with two specs each, one at the top and one in a describe,
 * each run once in both lesson projects, plus another file whose skipped test is not the
 * check's business.
 */
function report(startTime = new Date().toISOString()) {
  const both = () => LESSON_PROJECTS.map(passed);
  const suites: Suite[] = LESSON_SPECS.map((file) => ({
    title: file,
    file,
    specs: [{ title: "first", file, tests: both() }],
    suites: [{ title: "a describe", file, specs: [{ title: "second", file, tests: both() }] }],
  }));
  suites.push({
    title: "lesson.spec.ts",
    file: "lesson.spec.ts",
    specs: [
      {
        title: "elsewhere",
        file: "lesson.spec.ts",
        tests: [{ ...passed("desktop"), status: "skipped", results: [{ status: "skipped" }] }],
      },
    ],
  });
  return { stats: { startTime }, suites };
}
type Report = ReturnType<typeof report>;
const [RUN = "", DRAFTS = ""] = LESSON_SPECS;
/** The test of `project` in the file's described spec, to be changed by a mutation. */
function testOf(r: Report, file: string, project: string): Test {
  const found = r.suites
    .find((suite) => suite.file === file)
    ?.suites?.[0]?.specs[0]?.tests.find((entry) => entry.projectName === project);
  if (!found) throw new Error(`no test of ${project} in ${file}`);
  return found;
}
const described = (project: string, file: string) => `${project} › ${file} › a describe › second`;

describe("the lesson projects and files", () => {
  it("are the two lesson projects and the two lesson files of playwright.config.ts", () => {
    expect([...LESSON_PROJECTS]).toEqual(["desktop-lesson", "mobile-lesson"]);
    expect([...LESSON_SPECS].sort()).toEqual(["lesson-drafts.spec.ts", "lesson-run.spec.ts"]);
  });
});

describe("no lesson journey is skipped, retried or missing", () => {
  it("passes when every test of every lesson file ran once in each project named", () => {
    expect(lessonProblems(report(), LESSON_PROJECTS)).toEqual([]);
    expect(lessonProblems(report(), ["mobile-lesson"])).toEqual([]);
  });

  it("refuses a skipped test: by its status, its expected status or any attempt", () => {
    for (const [label, change] of [
      ["status", (t: Test) => Object.assign(t, { status: "skipped" })],
      ["expected status", (t: Test) => Object.assign(t, { expectedStatus: "skipped" })],
      ["an attempt", (t: Test) => Object.assign(t, { results: [{ status: "skipped" }] })],
    ] as const) {
      const r = report();
      change(testOf(r, RUN, "desktop-lesson"));
      expect(lessonProblems(r, LESSON_PROJECTS), label).toEqual([
        `${described("desktop-lesson", RUN)}: skipped`,
      ]);
    }
  });

  it("refuses a test retried, expected to fail, or interrupted", () => {
    for (const [label, change] of [
      [
        "retried",
        (t: Test) =>
          Object.assign(t, {
            status: "flaky",
            results: [{ status: "failed" }, { status: "passed" }],
          }),
      ],
      ["test.fail()", (t: Test) => Object.assign(t, { expectedStatus: "failed" })],
      ["interrupted", (t: Test) => Object.assign(t, { results: [{ status: "interrupted" }] })],
      ["failed", (t: Test) => Object.assign(t, { status: "unexpected" })],
    ] as const) {
      const r = report();
      change(testOf(r, DRAFTS, "mobile-lesson"));
      expect(lessonProblems(r, LESSON_PROJECTS), label).toEqual([
        `${described("mobile-lesson", DRAFTS)}: retried or not passed at the first attempt`,
      ]);
    }
  });

  it("refuses a test not run in a project that is named", () => {
    const r = report();
    const spec = r.suites.find((suite) => suite.file === RUN)?.suites?.[0]?.specs[0];
    if (spec) spec.tests = spec.tests.filter((entry) => entry.projectName !== "mobile-lesson");
    expect(lessonProblems(r, LESSON_PROJECTS)).toEqual([
      `${described("mobile-lesson", RUN)}: not run`,
    ]);
    expect(lessonProblems(r, ["desktop-lesson"])).toEqual([]);
  });

  it("refuses a lesson file with no test in a project, and a report with no lesson tests at all", () => {
    const r = report();
    r.suites = r.suites.filter((suite) => suite.file !== DRAFTS);
    expect(lessonProblems(r, ["desktop-lesson"])).toEqual([
      `desktop-lesson › ${DRAFTS}: no tests in the report`,
    ]);
    const empty = { ...report(), suites: [] };
    expect(lessonProblems(empty, ["mobile-lesson"])).toEqual(
      LESSON_SPECS.map((file) => `mobile-lesson › ${file}: no tests in the report`),
    );
    expect(lessonProblems({}, ["mobile-lesson"])).toHaveLength(LESSON_SPECS.length);
  });

  it("refuses no project, or one that is not a lesson project", () => {
    expect(lessonProblems(report(), [])).toEqual(["no projects named"]);
    for (const other of [
      "desktop",
      "mobile",
      "fixture-desktop",
      "runner-mobile",
      "desktop-lessons",
    ]) {
      expect(lessonProblems(report(), ["desktop-lesson", other]), other).toEqual([
        `unknown projects: ${other}`,
      ]);
    }
  });
});

describe("the report it reads is this run's", () => {
  // Read before any report below is built, so a report is never older (issue #108).
  const started = String(Math.floor(Date.now() / 1000));
  const fresh = () => JSON.stringify(report());

  it("accepts a fresh, clean report and says how many tests ran per project and file", () => {
    expect(checkLessonReport(fresh(), LESSON_PROJECTS, started)).toEqual({
      problems: [],
      summary: LESSON_PROJECTS.map(
        (project) => `${project} 4 (${LESSON_SPECS.map((file) => `${file} 2`).join(", ")})`,
      ).join("; "),
    });
  });

  it("refuses a stale report, no start time, no report, and one that is not JSON", () => {
    const stale = JSON.stringify(report("2026-01-01T00:00:00.000Z"));
    expect(checkLessonReport(stale, ["desktop-lesson"], started).problems).toEqual([
      "the Playwright report is older than this run (or has no start time): run the tests again",
    ]);
    expect(checkLessonReport(fresh(), ["desktop-lesson"], undefined).problems[0]).toMatch(
      /^E2E_STARTED_AT is not set/,
    );
    expect(checkLessonReport(null, ["desktop-lesson"], started).problems).toEqual([
      "no Playwright JSON report: it is written only when the run has CI=1",
    ]);
    expect(checkLessonReport("{", ["desktop-lesson"], started).problems).toEqual([
      "the Playwright report is not JSON",
    ]);
  });

  // Starts Node processes that compile the check with tsx (as tests/ci-skipped-tests.test.ts).
  it("as a command: exit 0 when clean, 1 with the problems when not or when the report is missing", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "lesson-skips-"));
    const script = path.resolve(import.meta.dirname, "../scripts/ci/no-skipped-lesson-tests.ts");
    const runWith = (file: string, projects: string[]) =>
      spawnSync(process.execPath, ["--import", "tsx", script, file, ...projects], {
        encoding: "utf8",
        env: { ...process.env, E2E_STARTED_AT: started },
      });
    const clean = path.join(dir, "clean.json");
    writeFileSync(clean, fresh());
    const ok = runWith(clean, ["desktop-lesson"]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toContain(`desktop-lesson 4 (${RUN} 2, ${DRAFTS} 2)`);

    const r = report();
    testOf(r, RUN, "desktop-lesson").status = "skipped";
    const skipped = path.join(dir, "skipped.json");
    writeFileSync(skipped, JSON.stringify(r));
    const bad = runWith(skipped, ["desktop-lesson"]);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain(`${described("desktop-lesson", RUN)}: skipped`);

    expect(runWith(clean, []).status).toBe(1);
    expect(runWith(clean, ["mobile"]).status).toBe(1);
    const absent = runWith(path.join(dir, "absent.json"), ["mobile-lesson"]);
    expect(absent.status).toBe(1);
    expect(absent.stderr).toContain("written only when the run has CI=1");
  }, 30_000);
});
