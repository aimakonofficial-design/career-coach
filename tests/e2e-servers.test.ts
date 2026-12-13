import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import config, {
  FIXTURE_SPECS,
  FIXTURE_URL,
  LESSON_SPECS,
  MAIN_URL,
  RUNNER_SPECS,
} from "../playwright.config";

// Plan item FX1: two servers in one Playwright run. A journey reaches the fixture server
// only from a fixture project, and a fixture project runs nothing but fixture journeys.
const dir = path.resolve(import.meta.dirname, "../e2e");
const specs = readdirSync(dir).filter((name) => name.endsWith(".spec.ts"));
const read = (name: string) => readFileSync(path.join(dir, name), "utf8");
const isFixture = (name: string) => name.endsWith(".fixture.spec.ts");

type Project = {
  name?: string;
  testMatch?: unknown;
  testIgnore?: unknown;
  use?: { baseURL?: string };
};
const projects = (config.projects ?? []) as Project[];
const servers = [config.webServer ?? []].flat();

describe("the two e2e servers", () => {
  it("have their own address, port and content; only the fixture server has CONTENT_DIR and TEST_NOW", () => {
    expect(MAIN_URL).not.toBe(FIXTURE_URL);
    expect(servers).toHaveLength(2);
    const [main, fixture] = servers;
    expect(main?.url).toBe(`${MAIN_URL}/api/health`);
    expect(fixture?.url).toBe(`${FIXTURE_URL}/api/health`);
    expect(main?.env).toMatchObject({ AUTH_URL: MAIN_URL, CONTENT_DIR: "", TEST_NOW: "" });
    expect(fixture?.env).toMatchObject({
      APP_ENV: "test",
      AUTH_URL: FIXTURE_URL,
      APP_ORIGIN: FIXTURE_URL,
      PORT: new URL(FIXTURE_URL).port,
      CONTENT_DIR: ".content-fixture",
      FEATURE_FLAGS: "course-locks,landing-exercise",
    });
    expect(fixture?.env?.TEST_NOW).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    // One build: the main server compiles the fixture content, then builds; the fixture
    // server only starts what was built.
    expect(main?.command).toBe("pnpm content:build-fixture && pnpm build && pnpm start");
    expect(fixture?.command).toBe("pnpm start");
  });

  // Follow-up 5 of #104: a process already on the fixture port (a foreign one, or a fixture
  // server left from an older build) was reused in silence, and journeys timed out. Never
  // reused, anything there fails the run at once with Playwright's "is already used".
  it("the fixture server is never reused, in CI or locally", () => {
    const [, fixture] = servers;
    expect(fixture?.reuseExistingServer).toBe(false);
    const source = readFileSync(
      path.resolve(import.meta.dirname, "../playwright.config.ts"),
      "utf8",
    );
    expect(source.match(/reuseExistingServer: false,/g)).toHaveLength(1);
  });

  it("are reached by separate projects: fixture specs only in the fixture projects, at the fixture address", () => {
    expect(projects.map((project) => project.name)).toEqual([
      "desktop",
      "desktop-lesson",
      "mobile",
      "mobile-lesson",
      "runner-desktop",
      "runner-mobile",
      "runner-firefox",
      "runner-webkit",
      "fixture-desktop",
      "fixture-mobile",
    ]);
    for (const project of projects) {
      if (project.name?.startsWith("fixture-")) {
        expect(project.testMatch, project.name).toBe(FIXTURE_SPECS);
        expect(project.testIgnore, project.name).toBeUndefined();
        expect(project.use?.baseURL, project.name).toBe(FIXTURE_URL);
      } else if (project.name?.startsWith("runner-")) {
        expect(project.testMatch, project.name).toBe(RUNNER_SPECS);
        expect(project.testIgnore, project.name).toBe(FIXTURE_SPECS);
        expect(project.use?.baseURL, project.name).toBeUndefined();
      } else if (project.name?.endsWith("-lesson")) {
        // Plan item CI6: the lesson spec files run in their own projects, on the main server.
        expect(project.testMatch, project.name).toBe(LESSON_SPECS);
        expect(project.testIgnore, project.name).toBeUndefined();
        expect(project.use?.baseURL, project.name).toBeUndefined();
      } else {
        // Plan item CI2: the runner's specs run in Chromium in their own projects; CI6: the
        // lesson specs in theirs.
        expect(project.testMatch, project.name).toBeUndefined();
        expect(project.testIgnore, project.name).toEqual([
          FIXTURE_SPECS,
          RUNNER_SPECS,
          ...LESSON_SPECS,
        ]);
        expect(project.use?.baseURL, project.name).toBeUndefined();
      }
    }
    expect(config.use?.baseURL).toBe(MAIN_URL);
    expect(FIXTURE_SPECS).toBe("**/*.fixture.spec.ts");
    expect(RUNNER_SPECS).toBe("runner*.spec.ts");
  });

  it("every fixture spec takes `test` from e2e/fixture-test.ts, which checks the address; no other spec does", () => {
    const fixtureSpecs = specs.filter(isFixture);
    expect(fixtureSpecs.length).toBeGreaterThanOrEqual(2);
    for (const name of specs) {
      const text = read(name);
      const viaGuard = /import \{[^}]*\btest\b[^}]*\} from "\.\/fixture-test";/.test(text);
      const direct = /import \{[^}]*\btest\b[^}]*\} from "@playwright\/test";/.test(text);
      if (isFixture(name)) {
        expect(viaGuard && !direct, name).toBe(true);
      } else {
        expect(text.includes("./fixture-test"), name).toBe(false);
      }
    }
    const guard = readFileSync(path.join(dir, "fixture-test.ts"), "utf8");
    expect(guard).toContain("{ auto: true }");
    expect(guard).toContain("expect(baseURL, ");
    expect(guard).toContain(".toBe(FIXTURE_URL)");
  });
});
