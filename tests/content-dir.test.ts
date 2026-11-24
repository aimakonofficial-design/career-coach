import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { buildContent } from "../scripts/content/build";

// Plan item FX1: the fixture server is the same build started with CONTENT_DIR, which
// env.ts allows only on development and test and only as a `.content-<name>` folder name.
// `content()` reads that folder, resolved once against the project (the working
// directory), and never anything a request names.
const repo = path.resolve(import.meta.dirname, "..");
const wired = vi.hoisted(() => ({ contentDir: undefined as string | undefined }));
vi.mock("@/server/env", () => ({ getEnv: () => ({ CONTENT_DIR: wired.contentDir }) }));

let project = "";
beforeAll(() => {
  project = mkdtempSync(path.join(tmpdir(), "content-dir-"));
  const schemas = path.join(repo, "content/schemas");
  const fixture = buildContent(
    path.join(repo, "tests/fixtures/content/e2e"),
    path.join(project, ".content-fixture"),
    project,
    schemas,
  );
  expect(fixture.ok, fixture.output).toBe(true);
  const real = buildContent(
    path.join(repo, "tests/fixtures/content"),
    path.join(project, ".content"),
    project,
    schemas,
  );
  expect(real.ok, real.output).toBe(true);
});
afterAll(() => rmSync(project, { recursive: true, force: true }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
});

/** A fresh `content()` (it keeps its store), started in `project` with this CONTENT_DIR. */
async function started(contentDir: string | undefined) {
  wired.contentDir = contentDir;
  vi.spyOn(process, "cwd").mockReturnValue(project);
  vi.resetModules();
  const { content } = await import("@/server/content");
  return content;
}

describe("content() and CONTENT_DIR", () => {
  it("unset: reads the project's .content", async () => {
    const content = await started(undefined);
    expect(
      content()
        .listCourses("en")
        .map((course) => course.id),
    ).toEqual(["w01-fixture-course"]);
  });

  it("set: reads that folder of the project instead, and only it", async () => {
    const content = await started(".content-fixture");
    expect(
      content()
        .listCourses("en")
        .map((course) => course.id),
    ).toEqual(["w01-fixture-first", "w02-fixture-second"]);
    expect(content().getCourse("en", "w01-fixture-course")).toBeNull();
    expect(content().getScreen("ru", "w02-fixture-second", 2)?.screen.title).toBe("Квадрат числа");
  });

  it("is resolved once, at the first read: a later change of the environment changes nothing", async () => {
    const content = await started(".content-fixture");
    expect(content().getCourse("en", "w02-fixture-second")).not.toBeNull();
    wired.contentDir = undefined;
    vi.mocked(process.cwd).mockReturnValue(path.join(project, "elsewhere"));
    expect(content().getCourse("en", "w02-fixture-second")).not.toBeNull();
  });

  it("no course id or lesson number reaches outside the chosen folder", async () => {
    const content = await started(".content-fixture");
    const store = content();
    for (const id of [
      "../.content/en/courses/w01-fixture-course",
      "../.content",
      "..",
      `w01-fixture-first/../../.content/en/courses/w01-fixture-course`,
      "w01-fixture-course",
      "%2e%2e",
      "",
    ]) {
      expect(store.getCourse("en", id), id).toBeNull();
      expect(store.getScreens("en", id), id).toBeNull();
      expect(store.getQuiz("en", id), id).toBeNull();
      expect(store.getPractice("en", id), id).toBeNull();
    }
    for (const n of ["../1", "1/..", "2/../../1", "-1", "0", "1e1", " 1"]) {
      expect(store.getScreen("en", "w01-fixture-first", n), n).toBeNull();
    }
    expect(store.getTrack("../fixture", { internal: true })).toBeNull();
  });
});
