import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { discover, loadSchemas } from "../scripts/content/discover";
import { buildReport, formatReport } from "../scripts/content/report";
import { validateContent } from "../scripts/content/validate";
import type { Finding } from "@/content/findings";

const repo = path.resolve(import.meta.dirname, "..");
const schemas = loadSchemas(path.join(repo, "content"));
const course = "w01-fixture-course";
const temps: string[] = [];

/** A private copy of the fixture tree that a test can break. */
function tree(change?: (dir: string) => void): string {
  const root = mkdtempSync(path.join(tmpdir(), "content-"));
  temps.push(root);
  cpSync(path.join(repo, "tests/fixtures/content"), root, { recursive: true });
  cpSync(path.join(repo, "content/schemas"), path.join(root, "schemas"), { recursive: true });
  change?.(path.join(root, "courses", course));
  return root;
}
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const brief = (findings: Finding[], level?: Finding["level"]) =>
  findings
    .filter((f) => !level || f.level === level)
    .map((f) => `${f.level} ${f.rule} ${f.file}${f.at ? ` ${f.at}` : ""}: ${f.message}`);

describe("discover", () => {
  it("loads the valid fixture with no errors or warnings beyond missing translations", () => {
    const { tree: loaded, findings } = discover(tree(), schemas);
    expect(brief(findings, "error")).toEqual([]);
    expect(brief(findings, "warning")).toEqual([
      `warning F6 courses/${course}/quiz.ru.json: not translated yet`,
      `warning F6 courses/${course}/practice.ru.json: not translated yet`,
      `warning F6 courses/${course}/screens.ru.json: not translated yet`,
      `warning F6 courses/${course}/lesson.ru.html: not translated yet`,
    ]);
    expect(findings.filter((f) => f.level === "info")).toHaveLength(4); // uz
    expect(loaded.tracks.map((t) => t.track.id)).toEqual(["fixture"]);
    const [entry] = loaded.courses;
    expect(entry?.id).toBe(course);
    expect(entry?.course?.title.en).toBe("Fixture course");
    expect(entry?.quiz.en).toHaveLength(10);
    expect(entry?.screens.en).toHaveLength(4);
    expect(entry?.lessonHtml.en).toContain("<h3");
    expect(entry?.quiz.ru).toBeUndefined();
  });

  it("F1: reports invalid JSON with the parser's position and leaves the file out", () => {
    const root = tree((dir) => writeFileSync(path.join(dir, "quiz.en.json"), '[["q", ], ]'));
    const { tree: loaded, findings } = discover(root, schemas);
    const errors = brief(findings, "error");
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(
      /^error F1 courses\/w01-fixture-course\/quiz\.en\.json: is not valid JSON: /,
    );
    expect(loaded.courses[0]?.quiz.en).toBeUndefined();
  });

  it("F1: rejects a byte-order mark", () => {
    const root = tree((dir) => writeFileSync(path.join(dir, "practice.en.json"), "﻿[]"));
    expect(brief(discover(root, schemas).findings, "error")).toEqual([
      `error F1 courses/${course}/practice.en.json: starts with a byte-order mark; save as UTF-8 without BOM`,
    ]);
  });

  it("F2: reports each schema problem with its location and leaves the file out", () => {
    const root = tree((dir) =>
      writeFileSync(path.join(dir, "practice.en.json"), '[{"title":"x"}]'),
    );
    const { tree: loaded, findings } = discover(root, schemas);
    expect(brief(findings, "error")).toEqual([
      `error F2 courses/${course}/practice.en.json /: must NOT have fewer than 3 items (has 1)`,
      `error F2 courses/${course}/practice.en.json /0: missing "task"`,
      `error F2 courses/${course}/practice.en.json /0: missing "starter"`,
      `error F2 courses/${course}/practice.en.json /0: missing "checks"`,
    ]);
    expect(loaded.courses[0]?.practice.en).toBeUndefined();
  });

  it("F3: required English files and course.json", () => {
    const root = tree((dir) => {
      for (const name of ["course.json", "quiz.en.json", "practice.en.json", "lesson.en.html"]) {
        rmSync(path.join(dir, name));
      }
    });
    expect(brief(discover(root, schemas).findings, "error")).toEqual([
      `error F3 courses/${course}/course.json: missing`,
      `error F3 courses/${course}/quiz.en.json: missing`,
      `error F3 courses/${course}/practice.en.json: missing`,
      `error F3 courses/${course}/lesson.en.html: missing`,
    ]);
  });

  it("F4: a course without screens is a warning, not an error", () => {
    const root = tree((dir) => rmSync(path.join(dir, "screens.en.json")));
    const { findings } = discover(root, schemas);
    expect(brief(findings, "error")).toEqual([]);
    expect(brief(findings).filter((line) => line.includes("F4"))).toEqual([
      `warning F4 courses/${course}/screens.en.json: lessons pending: this course has no screens yet`,
    ]);
    // No "not translated" noise for a file that does not exist in English either.
    expect(brief(findings).filter((line) => line.includes("screens.ru"))).toEqual([]);
  });

  it("F5: a translation without its English file, and unknown files", () => {
    const root = tree((dir) => {
      cpSync(path.join(dir, "screens.en.json"), path.join(dir, "screens.ru.json"));
      rmSync(path.join(dir, "screens.en.json"));
      writeFileSync(path.join(dir, "quiz.de.json"), "[]");
      writeFileSync(path.join(dir, "notes.txt"), "x");
      writeFileSync(path.join(dir, "review-log.md"), "allowed");
      writeFileSync(path.join(dir, ".DS_Store"), "ignored");
    });
    writeFileSync(path.join(root, "courses", "stray.json"), "{}");
    writeFileSync(path.join(root, "tracks", "notes.md"), "x");
    expect(brief(discover(root, schemas).findings, "error")).toEqual([
      "error F5 tracks/notes.md: unknown file",
      "error F5 courses/stray.json: unknown file; a course is a folder",
      `error F5 courses/${course}/screens.ru.json: translation exists but screens.en.json does not`,
      `error F5 courses/${course}/notes.txt: unknown file in a course folder`,
      `error F5 courses/${course}/quiz.de.json: unknown file in a course folder`,
    ]);
  });

  it("reports a tree with no valid track", () => {
    const root = tree();
    rmSync(path.join(root, "tracks", "fixture.json"));
    expect(brief(discover(root, schemas).findings, "error")).toEqual([
      "error F3 tracks/: no valid track file",
    ]);
  });

  it("--course limits the run and reports an unknown id", () => {
    expect(discover(tree(), schemas, { course }).tree.courses).toHaveLength(1);
    expect(brief(discover(tree(), schemas, { course: "w99-nope" }).findings, "error")).toEqual([
      "error F3 courses/w99-nope: no such course folder",
    ]);
  });
});

describe("report", () => {
  const finding = (over: Partial<Finding>): Finding => ({
    level: "error",
    rule: "F2",
    course: "w02-b",
    file: "courses/w02-b/quiz.en.json",
    message: "broken",
    ...over,
  });

  it("groups by course, errors first, lists pending lessons, hides info", () => {
    const report = buildReport(3, [
      finding({ level: "warning", rule: "F6", message: "not translated yet" }),
      finding({ at: "/3", message: 'missing "expl"' }),
      finding({
        course: "w01-a",
        file: "courses/w01-a/course.json",
        rule: "F3",
        message: "missing",
      }),
      finding({ course: null, file: "tracks/x.json", rule: "F1", message: "is not valid JSON" }),
      finding({ level: "warning", rule: "F4", course: "w03-c", message: "lessons pending" }),
      finding({ level: "info", rule: "F6", message: "not translated yet" }),
    ]);
    expect(formatReport(report)).toBe(
      [
        "(tracks and tree)",
        "  ERROR   · F1 · tracks/x.json · is not valid JSON",
        "",
        "w01-a",
        "  ERROR   · F3 · courses/w01-a/course.json · missing",
        "",
        "w02-b",
        '  ERROR   · F2 · courses/w02-b/quiz.en.json · /3 · missing "expl"',
        "  WARNING · F6 · courses/w02-b/quiz.en.json · not translated yet",
        "",
        "Lessons pending (no screens yet): 1 course",
        "  w03-c",
        "",
        "3 courses checked · 3 errors · 2 warnings · 1 info",
        "FAILED: fix the errors above.",
      ].join("\n"),
    );
  });

  it("says OK when there are no errors", () => {
    expect(formatReport(buildReport(1, []))).toBe(
      "1 course checked · 0 errors · 0 warnings · 0 info\nOK: no errors.",
    );
  });
});

describe("validateContent", () => {
  it("runs on a tree and returns a sorted report", () => {
    const report = validateContent({ root: tree(), exec: false });
    expect(report.courses).toBe(1);
    expect(report.findings.filter((f) => f.level === "error")).toEqual([]);
  });

  it("the real content package has no file-level errors and 61 courses with lessons pending", () => {
    const report = validateContent({ root: path.join(repo, "content"), exec: false });
    expect(report.courses).toBe(62);
    expect(brief(report.findings, "error")).toEqual([]);
    expect(report.lessonsPending).toHaveLength(61);
    expect(report.lessonsPending).not.toContain("w01-python-that-runs-unattended");
  });
});
