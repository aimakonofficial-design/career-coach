import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildContent } from "../scripts/content/build";
import { run } from "../scripts/content/validate";
import type { ParseTests } from "@/content/assert-placement";
import { createContentStore } from "@/server/content";

// Plan item FX1: the fixture server's content (tests/fixtures/content/e2e) is valid content,
// checked and built by the same validator and build as the real content. The tree has no
// schemas of its own: `--schemas` names the real ones. The validator with execution and
// Python's X10 run on it in CI (the course-code job) and in `pnpm content:validate`.
const repo = path.resolve(import.meta.dirname, "..");
const root = path.join(repo, "tests/fixtures/content/e2e");
const schemas = path.join(repo, "content/schemas");
const noPython: ParseTests = async (texts) => texts.map(() => ({ asserts: 1, nested: [] }));

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

describe("--schemas", () => {
  it("the validator checks the fixture server's tree against the real schemas, with no errors and no warnings", async () => {
    const result = await run(["--root", root, "--schemas", schemas, "--no-exec"], noPython);
    expect(result.exitCode, result.output).toBe(0);
    expect(result.output).toContain("2 courses checked · 0 errors · 0 warnings");
  });

  it("without it, a tree with no schemas folder is refused; an empty or missing one too", async () => {
    expect(await run(["--root", root, "--no-exec"], noPython)).toEqual({
      exitCode: 2,
      output: expect.stringMatching(/expected a "schemas" folder there/),
    });
    expect((await run(["--root", root, "--schemas", ""], noPython)).output).toContain(
      "--schemas needs a folder",
    );
    const missing = await run(["--root", root, "--schemas", path.join(root, "nope")], noPython);
    expect(missing.exitCode).toBe(2);
    expect(missing.output).toContain("no schemas folder at");
  });
});

describe("the fixture server's content", () => {
  const base = mkdtempSync(path.join(tmpdir(), "fixture-server-"));
  temps.push(base);
  const out = path.join(base, ".content-fixture");
  const built = buildContent(root, out, base, schemas);
  const store = createContentStore(out);

  it("builds", () => {
    expect(built.ok, built.output).toBe(true);
  });

  it("has two courses with lessons in one track, in order, each with exercises, tests, a quiz, practice and deliverables in English and Russian", () => {
    const track = store.getTrack("fixture", { internal: true });
    expect(track?.phases.flatMap((phase) => phase.courses)).toEqual([
      "w01-fixture-first",
      "w02-fixture-second",
    ]);
    for (const id of ["w01-fixture-first", "w02-fixture-second"]) {
      for (const locale of ["en", "ru"] as const) {
        const where = `${id} ${locale}`;
        const screens = store.getScreens(locale, id);
        expect(screens?.sourceLocale, where).toBe(locale);
        const exercises = screens!.screens.filter((screen) => screen.exercise);
        expect(exercises.length, where).toBeGreaterThanOrEqual(2);
        for (const screen of exercises) expect(screen.exercise!.tests, where).toMatch(/^assert /);
        expect(store.getQuiz(locale, id)?.sourceLocale, where).toBe(locale);
        expect(store.getQuiz(locale, id)?.items, where).toHaveLength(10);
        expect(store.getPractice(locale, id)?.sourceLocale, where).toBe(locale);
        expect(store.getCourse(locale, id)?.deliverables.length, where).toBeGreaterThan(0);
      }
    }
  });

  it("has one torch exercise, the first course's lesson 4, in English and Russian: the stub runner's lesson (plan item A2)", () => {
    for (const locale of ["en", "ru"] as const) {
      const torch = ["w01-fixture-first", "w02-fixture-second"].flatMap((id) =>
        store
          .getScreens(locale, id)!
          .screens.filter((screen) => screen.exercise?.runtime === "torch")
          .map((screen) => `${id}/${screen.n}`),
      );
      expect(torch, locale).toEqual(["w01-fixture-first/4"]);
    }
  });

  it("is told apart from the real content by its ids: every course is w..-fixture-…", () => {
    const ids = store.listCourses("en").map((course) => course.id);
    expect(ids).toHaveLength(2);
    for (const id of ids) expect(id).toMatch(/^w\d\d-fixture-/);
  });
});
