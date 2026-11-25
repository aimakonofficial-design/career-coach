import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkFixtureReport,
  FIXTURE_JOURNEYS,
  FIXTURE_PROJECTS,
  fixtureProblems,
  runsFixtureFile,
} from "../scripts/ci/fixture-skips";

// Follow-up 8 of #104: the fixture server's specs carry the fail-closed and leak proofs, so
// a skipped, retried or missing one fails CI like a runner journey does. e2e/fixture-server.spec.ts
// runs in `desktop` and `mobile`; the `*.fixture.spec.ts` files in `fixture-desktop` and
// `fixture-mobile`. The journeys are pinned in scripts/ci/fixture-journeys.json.

type Test = {
  projectName: string;
  status: string;
  expectedStatus?: string;
  results?: { status: string }[];
};
type Spec = { title: string; file: string; tests: Test[] };
type Suite = { title: string; file: string; specs: Spec[]; suites?: Suite[] };

const passed = (projectName: string, extra: Partial<Test> = {}): Test => ({
  projectName,
  status: "expected",
  expectedStatus: "passed",
  results: [{ status: "passed" }],
  ...extra,
});

/** A report as Playwright writes it: each pinned journey once in each project that runs its file. */
function pinnedReport(
  names: readonly string[] = FIXTURE_JOURNEYS,
  testOf: (project: string, name: string) => Test | null = (project) => passed(project),
) {
  const files = new Map<string, Suite>();
  for (const name of names) {
    const [file = "", ...rest] = name.split(" › ");
    const title = rest.pop() ?? "";
    let suite = files.get(file) ?? { title: file, file, specs: [], suites: [] };
    files.set(file, suite);
    for (const describe of rest) {
      const inner = suite.suites?.find((child) => child.title === describe);
      const next = inner ?? { title: describe, file, specs: [], suites: [] };
      if (!inner) suite.suites?.push(next);
      suite = next;
    }
    const tests = FIXTURE_PROJECTS.filter((project) => runsFixtureFile(project, file))
      .map((project) => testOf(project, name))
      .filter((entry): entry is Test => entry !== null);
    suite.specs.push({ title, file, tests });
  }
  return { stats: { startTime: new Date().toISOString() }, suites: [...files.values()] };
}

const [serverJourney = "", ...restOfJourneys] = FIXTURE_JOURNEYS;
const fixtureJourney = restOfJourneys.find((name) => name.includes(".fixture.spec.ts")) ?? "";

describe("the fixture journeys are the pinned ones (scripts/ci/fixture-journeys.json)", () => {
  it("passes when every project ran exactly its files' pinned journeys, once each, at the first attempt", () => {
    expect(fixtureProblems(pinnedReport(), FIXTURE_PROJECTS)).toEqual([]);
  });

  it("names the four projects, and which files each one runs", () => {
    expect([...FIXTURE_PROJECTS]).toEqual([
      "desktop",
      "mobile",
      "fixture-desktop",
      "fixture-mobile",
    ]);
    for (const project of ["desktop", "mobile"]) {
      expect(runsFixtureFile(project, "fixture-server.spec.ts")).toBe(true);
      expect(runsFixtureFile(project, "course-locks.fixture.spec.ts")).toBe(false);
      expect(runsFixtureFile(project, "course-locks.spec.ts")).toBe(false);
    }
    for (const project of ["fixture-desktop", "fixture-mobile"]) {
      expect(runsFixtureFile(project, "fixture-server.spec.ts")).toBe(false);
      expect(runsFixtureFile(project, "course-locks.fixture.spec.ts")).toBe(true);
      expect(runsFixtureFile(project, "sub/x.fixture.spec.ts")).toBe(true);
    }
  });

  it("a skipped journey fails, however it was skipped, naming the project", () => {
    for (const extra of [
      { status: "skipped", results: [{ status: "skipped" }] },
      { expectedStatus: "skipped" },
      { results: [{ status: "skipped" }] },
    ]) {
      const report = pinnedReport(FIXTURE_JOURNEYS, (project, name) =>
        project === "fixture-mobile" && name === fixtureJourney
          ? passed(project, extra)
          : passed(project),
      );
      expect(fixtureProblems(report, FIXTURE_PROJECTS)).toEqual([
        `fixture-mobile › ${fixtureJourney}: skipped`,
      ]);
    }
  });

  it("a retried journey fails, even when its second attempt passed (flaky)", () => {
    const report = pinnedReport(FIXTURE_JOURNEYS, (project, name) =>
      project === "desktop" && name === serverJourney
        ? passed(project, {
            status: "flaky",
            results: [{ status: "failed" }, { status: "passed" }],
          })
        : passed(project),
    );
    expect(fixtureProblems(report, FIXTURE_PROJECTS)).toEqual([
      `desktop › ${serverJourney}: retried or not passed at the first attempt`,
    ]);
  });

  // Security on #105: a test marked `test.fail()` passes the run when it fails (expected
  // "failed", one failed attempt), and an interrupted one is not a pass either.
  it("a journey expected to fail, or interrupted, is not a pass", () => {
    for (const [extra, label] of [
      [{ expectedStatus: "failed", results: [{ status: "failed" }] }, "test.fail()"],
      [{ status: "unexpected", results: [{ status: "interrupted" }] }, "interrupted"],
      [{ results: [{ status: "interrupted" }] }, "interrupted, reported as expected"],
      [{ results: [{ status: "timedOut" }] }, "timed out, reported as expected"],
    ] satisfies [Partial<Test>, string][]) {
      const report = pinnedReport(FIXTURE_JOURNEYS, (project, name) =>
        project === "fixture-desktop" && name === fixtureJourney
          ? passed(project, extra)
          : passed(project),
      );
      expect(fixtureProblems(report, FIXTURE_PROJECTS), label).toEqual([
        `fixture-desktop › ${fixtureJourney}: retried or not passed at the first attempt`,
      ]);
    }
  });

  it("the desktop job's report checked for the mobile projects says each journey once", () => {
    const desktopOnly = pinnedReport(FIXTURE_JOURNEYS, (project) =>
      project === "desktop" || project === "fixture-desktop" ? passed(project) : null,
    );
    const problems = fixtureProblems(desktopOnly, ["mobile", "fixture-mobile"]);
    for (const name of FIXTURE_JOURNEYS) {
      expect(problems.filter((line) => line.includes(name))).toHaveLength(1);
    }
    expect(problems.filter((line) => line.endsWith(": not run"))).toHaveLength(
      FIXTURE_JOURNEYS.length,
    );
  });

  it("a journey missing from a project, deleted, renamed or added without the list fails", () => {
    const filtered = pinnedReport(FIXTURE_JOURNEYS, (project, name) =>
      project === "mobile" && name === serverJourney ? null : passed(project),
    );
    expect(fixtureProblems(filtered, ["mobile"])).toEqual([
      // One line for the journey (qa on #105): "not run" says it; "missing" would repeat it.
      `mobile › ${serverJourney}: not run`,
      `mobile: ${FIXTURE_JOURNEYS.filter((name) => name.startsWith("fixture-server.spec.ts")).length - 1} fixture journeys ran, ${FIXTURE_JOURNEYS.filter((name) => name.startsWith("fixture-server.spec.ts")).length} are pinned`,
    ]);
    const renamed = FIXTURE_JOURNEYS.map((name) =>
      name === fixtureJourney ? `${name} (renamed)` : name,
    );
    expect(fixtureProblems(pinnedReport(renamed), ["fixture-desktop"])).toEqual([
      `fixture-desktop › ${fixtureJourney}: missing (pinned in scripts/ci/fixture-journeys.json)`,
      `fixture-desktop › ${fixtureJourney} (renamed): not in scripts/ci/fixture-journeys.json`,
    ]);
  });

  it("a project with none of its files in the report fails: the check must be looking at something", () => {
    expect(fixtureProblems({}, ["desktop"])).toContain(
      "desktop: no fixture journeys in the report",
    );
  });

  it("refuses no project or one that runs no fixture spec", () => {
    expect(fixtureProblems(pinnedReport(), [])).toEqual(["no projects named"]);
    expect(fixtureProblems(pinnedReport(), ["desktop", "runner-webkit"])).toEqual([
      "unknown projects: runner-webkit",
    ]);
  });

  it("the committed list: no duplicate, only fixture specs, every fixture spec file in it", () => {
    expect(new Set(FIXTURE_JOURNEYS).size).toBe(FIXTURE_JOURNEYS.length);
    for (const name of FIXTURE_JOURNEYS) {
      expect(name).toMatch(/^(fixture-server\.spec\.ts|[\w-]+\.fixture\.spec\.ts) › .+$/);
    }
    const files = readdirSync(path.resolve(import.meta.dirname, "../e2e")).filter(
      (name) => name === "fixture-server.spec.ts" || name.endsWith(".fixture.spec.ts"),
    );
    expect(new Set(FIXTURE_JOURNEYS.map((name) => name.split(" › ")[0]))).toEqual(new Set(files));
  });
});

describe("the fixture specs hold no skip, fixme, fail, only or retry in their source", () => {
  const dir = path.resolve(import.meta.dirname, "../e2e");
  const files = readdirSync(dir).filter(
    (name) =>
      name === "fixture-server.spec.ts" ||
      name.endsWith(".fixture.spec.ts") ||
      name === "fixture-test.ts",
  );
  const FORBIDDEN = /\.(?:skip|fixme|fail|only)\b|\bretries\b|\.configure\(/;

  it("reads all of them", () => {
    expect(files.length).toBeGreaterThanOrEqual(4);
  });

  it.each(files)("%s", (name) => {
    expect(readFileSync(path.join(dir, name), "utf8")).not.toMatch(FORBIDDEN);
  });

  it("the pattern sees each way to switch a test off or retry it", () => {
    for (const line of [
      "test.skip(!process.env.CI, 'later');",
      "test.fixme('x', async () => {});",
      "test.fail();",
      "test.only('x', async () => {});",
      "test.describe.configure({ retries: 2 });",
      "test.describe.skip('x', () => {});",
    ]) {
      expect(line).toMatch(FORBIDDEN);
    }
  });
});

describe("the fixture check as a command", () => {
  // When "the run began": read before any report in these tests is written, so a report's
  // start time is never earlier, even when a second boundary falls between (issue #108).
  const started = String(Math.floor(Date.now() / 1000));
  const script = path.resolve(import.meta.dirname, "../scripts/ci/no-skipped-fixture-tests.ts");
  const dir = mkdtempSync(path.join(tmpdir(), "fixture-skipped-"));
  const runWith = (file: string, projects: string[], begun = started) =>
    spawnSync(process.execPath, ["--import", "tsx", script, file, ...projects], {
      encoding: "utf8",
      env: { ...process.env, E2E_STARTED_AT: begun },
    });

  // Each run starts a Node process that compiles the check with tsx, several in a row;
  // under load that passed Vitest's 5-second default once (security on #105).
  it("exit 0 with the counts when clean; 1 with the list when not; 1 for a stale or missing report", () => {
    const clean = path.join(dir, "clean.json");
    writeFileSync(clean, JSON.stringify(pinnedReport()));
    const ok = runWith(clean, ["desktop", "fixture-desktop"]);
    expect(ok.status, ok.stderr).toBe(0);
    const server = FIXTURE_JOURNEYS.filter((name) => name.startsWith("fixture-server.spec.ts"));
    expect(ok.stdout).toContain(
      `Every fixture journey ran once, at the first attempt, in desktop, fixture-desktop: desktop ${server.length}, fixture-desktop ${FIXTURE_JOURNEYS.length - server.length} (${FIXTURE_JOURNEYS.length} pinned).`,
    );

    const skipped = path.join(dir, "skipped.json");
    writeFileSync(
      skipped,
      JSON.stringify(
        pinnedReport(FIXTURE_JOURNEYS, (project) => passed(project, { expectedStatus: "skipped" })),
      ),
    );
    const bad = runWith(skipped, ["mobile", "fixture-mobile"]);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain(`fixture-mobile › ${fixtureJourney}: skipped`);

    const later = String(Math.floor(Date.now() / 1000) + 60);
    expect(runWith(clean, ["desktop"], later).stderr).toContain("older than this run");
    expect(runWith(path.join(dir, "absent.json"), ["desktop"]).stderr).toContain(
      "written only when the run has CI=1",
    );
    expect(runWith(clean, []).status).toBe(1);
  }, 30_000);

  it("checkFixtureReport refuses without the start time", () => {
    expect(checkFixtureReport("{}", ["desktop"], undefined).problems[0]).toMatch(
      /^E2E_STARTED_AT is not set/,
    );
  });
});
