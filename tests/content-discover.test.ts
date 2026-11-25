import { execFileSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { discover, loadSchemas } from "../scripts/content/discover";
import { buildReport, formatReport } from "../scripts/content/report";
import { run, validateContent } from "../scripts/content/validate";
import type { ParseTests } from "@/content/assert-placement";
import type { Finding } from "@/content/findings";

const repo = path.resolve(import.meta.dirname, "..");
const schemas = loadSchemas(path.join(repo, "content"));
const course = "w01-fixture-course";
const temps: string[] = [];
// Rule X10's parser is Python in a worker thread; these tests replace it so that
// `pnpm test` starts no interpreter. X10 with real Python is tested in
// assert-placement.pyodide.test.ts and content-execute.pyodide.test.ts.
const noPython: ParseTests = async (texts) => texts.map(() => ({ asserts: 1, nested: [] }));
const cli = (argv: string[], parse: ParseTests = noPython) => run(argv, parse);

/** A private copy of the fixture tree that a test can break. */
function tree(change?: (dir: string) => void): string {
  const root = mkdtempSync(path.join(tmpdir(), "content-"));
  temps.push(root);
  cpSync(path.join(repo, "tests/fixtures/content"), root, { recursive: true });
  cpSync(path.join(repo, "content/schemas"), path.join(root, "schemas"), { recursive: true });
  // The real list of code that cannot run belongs to the real content, not to the fixture.
  rmSync(path.join(root, "schemas", "not-executed.json"), { force: true });
  rmSync(path.join(root, "html-cases"), { recursive: true, force: true });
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
    // uz: the course's four files and the landing exercise.
    expect(brief(findings, "info")).toHaveLength(5);
    expect(brief(findings, "info")).toContain(
      "info F6 landing/exercise.uz.json: not translated yet",
    );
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

  it("F1: rejects bytes that are not UTF-8, in JSON and in lesson HTML", () => {
    const root = tree((dir) => {
      writeFileSync(path.join(dir, "course.json"), Buffer.from([0x7b, 0xc3, 0x28, 0xff, 0x7d]));
      writeFileSync(path.join(dir, "lesson.en.html"), Buffer.from([0x3c, 0x70, 0xff]));
    });
    const { tree: loaded, findings } = discover(root, schemas);
    expect(brief(findings, "error")).toEqual([
      `error F1 courses/${course}/course.json: is not valid UTF-8; save as UTF-8 without BOM`,
      `error F1 courses/${course}/lesson.en.html: is not valid UTF-8; save as UTF-8 without BOM`,
    ]);
    expect(loaded.courses[0]?.course).toBeNull();
    expect(loaded.courses[0]?.lessonHtml.en).toBeUndefined();
  });

  it("F1: rejects an empty file and a BOM in lesson HTML", () => {
    const root = tree((dir) => {
      writeFileSync(path.join(dir, "quiz.en.json"), "");
      writeFileSync(path.join(dir, "lesson.en.html"), "\ufeff<p>x</p>");
    });
    expect(brief(discover(root, schemas).findings, "error")).toEqual([
      `error F1 courses/${course}/quiz.en.json: is empty`,
      `error F1 courses/${course}/lesson.en.html: starts with a byte-order mark; save as UTF-8 without BOM`,
    ]);
  });

  it("F1: UTF-16 and unreadable files are findings with a plain message", () => {
    const root = tree((dir) => {
      writeFileSync(path.join(dir, "quiz.en.json"), Buffer.from("[]", "utf16le"));
      chmodSync(path.join(dir, "practice.en.json"), 0o000);
      mkdirSync(path.join(dir, "review-log.md"));
    });
    expect(brief(discover(root, schemas).findings, "error")).toEqual([
      `error F1 courses/${course}/quiz.en.json: contains NUL bytes (UTF-16?); save as UTF-8 without BOM`,
      `error F1 courses/${course}/practice.en.json: cannot be read (EACCES)`,
      `error F5 courses/${course}/review-log.md: expected a file`,
    ]);
  });

  it("F1: a key repeated in one object is an error with its location", () => {
    const root = tree((dir) =>
      writeFileSync(
        path.join(dir, "practice.en.json"),
        '[{"title":"a","task":"t","starter":"s","checks":"c","title":"b"},{"x":{"k":1,"k":2}}]',
      ),
    );
    const { tree: loaded, findings } = discover(root, schemas);
    expect(brief(findings, "error")).toEqual([
      `error F1 courses/${course}/practice.en.json /0/title: this key appears more than once in the same object`,
      `error F1 courses/${course}/practice.en.json /1/x/k: this key appears more than once in the same object`,
    ]);
    expect(loaded.courses[0]?.practice.en).toBeUndefined();
  });

  it("F1: a repeated key in a track file is one finding, with no follow-on findings", async () => {
    const root = tree();
    writeFileSync(
      path.join(root, "tracks", "fixture.json"),
      '{"id":"fixture","id":"x","id":"y","name":"n","visibility":"internal","phases":[]}',
    );
    const { tree: loaded, findings } = discover(root, schemas);
    expect(brief(findings, "error")).toEqual([
      "error F1 tracks/fixture.json /id: this key appears more than once in the same object",
    ]);
    expect(loaded).toMatchObject({ tracks: [], brokenTracks: 1 });
    expect((await cli(["--root", root, "--no-exec"])).output).not.toContain(
      "not listed in any track",
    );
  });

  it("F1: JSON nested too deeply to check is a finding on that file, not a crash", () => {
    const deep = "[".repeat(20000) + "]".repeat(20000);
    const root = tree((dir) => writeFileSync(path.join(dir, "practice.en.json"), deep));
    expect(brief(discover(root, schemas).findings, "error")).toEqual([
      `error F1 courses/${course}/practice.en.json: is nested too deeply to check`,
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

  it("F5: a folder or a link where a file is expected is a finding, not a crash", () => {
    const root = tree((dir) => {
      rmSync(path.join(dir, "quiz.en.json"));
      mkdirSync(path.join(dir, "quiz.en.json"));
      symlinkSync(path.join(dir, "course.json"), path.join(dir, "practice.ru.json"));
    });
    mkdirSync(path.join(root, "tracks", "sub.json"));
    symlinkSync(path.join(root, "nowhere"), path.join(root, "courses", "w02-broken-link"));
    symlinkSync(path.join(root, "courses", course), path.join(root, "courses", "w03-linked"));
    expect(brief(discover(root, schemas).findings, "error")).toEqual([
      "error F5 tracks/sub.json: expected a file",
      `error F5 courses/${course}/quiz.en.json: expected a file`,
      `error F5 courses/${course}/practice.ru.json: symbolic links are not allowed in content`,
      "error F5 courses/w02-broken-link: symbolic links are not allowed in content",
      "error F5 courses/w03-linked: symbolic links are not allowed in content",
    ]);
  });

  it.each(["quiz", "practice"] as const)(
    "a %s translation is left out of the tree while its English file is invalid",
    (kind) => {
      const root = tree((dir) => {
        cpSync(path.join(dir, `${kind}.en.json`), path.join(dir, `${kind}.ru.json`));
        writeFileSync(path.join(dir, `${kind}.en.json`), "[]");
      });
      const { tree: loaded, findings } = discover(root, schemas);
      expect(loaded.courses[0]?.[kind]).toEqual({});
      expect(brief(findings, "error").every((line) => line.includes(`${kind}.en.json`))).toBe(true);
      expect(brief(findings).filter((line) => line.includes(`${kind}.ru.json`))).toEqual([]);
    },
  );

  it("a translation that fails its schema is reported and left out; English stays", () => {
    const root = tree((dir) => writeFileSync(path.join(dir, "quiz.ru.json"), "[]"));
    const { tree: loaded, findings } = discover(root, schemas);
    expect(brief(findings, "error")).toEqual([
      `error F2 courses/${course}/quiz.ru.json /: must NOT have fewer than 10 items (has 0)`,
    ]);
    expect(Object.keys(loaded.courses[0]?.quiz ?? {})).toEqual(["en"]);
  });

  it("F5: translations of quiz, practice and lesson without English", () => {
    const root = tree((dir) => {
      for (const [en, ru] of [
        ["quiz.en.json", "quiz.ru.json"],
        ["practice.en.json", "practice.uz.json"],
        ["lesson.en.html", "lesson.ru.html"],
      ] as const) {
        cpSync(path.join(dir, en), path.join(dir, ru));
        rmSync(path.join(dir, en));
      }
    });
    const { tree: loaded, findings } = discover(root, schemas);
    expect(brief(findings, "error").filter((line) => line.includes("F5"))).toEqual([
      `error F5 courses/${course}/quiz.ru.json: translation exists but quiz.en.json does not`,
      `error F5 courses/${course}/practice.uz.json: translation exists but practice.en.json does not`,
      `error F5 courses/${course}/lesson.ru.html: translation exists but lesson.en.html does not`,
    ]);
    expect(loaded.courses[0]).toMatchObject({ quiz: {}, practice: {}, lessonHtml: {} });
  });

  it("reads the retired course ids from retired-courses.json; none when the file is absent", () => {
    expect(discover(tree(), schemas).tree.retiredCourseIds).toEqual([]);
    const root = tree();
    writeFileSync(
      path.join(root, "retired-courses.json"),
      JSON.stringify({ retired_course_ids: ["w07-gone"] }),
    );
    const { tree: loaded, findings } = discover(root, schemas);
    expect(loaded.retiredCourseIds).toEqual(["w07-gone"]);
    expect(brief(findings, "error")).toEqual([]);
    writeFileSync(
      path.join(root, "retired-courses.json"),
      JSON.stringify({ retired_course_ids: ["Gone"] }),
    );
    const broken = discover(root, schemas);
    expect(brief(broken.findings, "error")).toEqual([
      "error F2 retired-courses.json /retired_course_ids/0: must be a course id: w, two digits, then lowercase words joined by hyphens (w01-like-this)",
    ]);
    expect(broken.tree.retiredCourseIds).toEqual([]);
    writeFileSync(path.join(root, "retired-courses.json"), "{ nope");
    expect(brief(discover(root, schemas).findings, "error")).toEqual([
      expect.stringMatching(/^error F1 retired-courses\.json: is not valid JSON/),
    ]);
  });

  it("F3: a tree with no course folders does not pass", () => {
    const root = tree();
    rmSync(path.join(root, "courses"), { recursive: true });
    expect(brief(discover(root, schemas).findings, "error")).toEqual([
      "error F3 courses/: no course folders",
    ]);
  });

  it("reports a tree with no valid track", () => {
    const root = tree();
    rmSync(path.join(root, "tracks", "fixture.json"));
    expect(brief(discover(root, schemas).findings, "error")).toEqual([
      "error F3 tracks/: no track file",
    ]);
  });

  it("a broken track file is reported once, without a second 'no track' line", () => {
    const root = tree();
    writeFileSync(path.join(root, "tracks", "fixture.json"), "{");
    const { tree: loaded, findings } = discover(root, schemas);
    const errors = brief(findings, "error");
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/^error F1 tracks\/fixture\.json: is not valid JSON/);
    expect(loaded).toMatchObject({ tracks: [], brokenTracks: 1 });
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
    const report = buildReport(
      3,
      [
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
        finding({
          rule: "F4",
          course: "w04-d",
          file: "courses/w04-d/x",
          message: "an F4 error is listed",
        }),
      ],
      { status: "skipped" },
      null,
    );
    expect(report).toMatchObject({ ok: false, counts: { error: 4, warning: 2, info: 1 } });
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
        "w04-d",
        "  ERROR   · F4 · courses/w04-d/x · an F4 error is listed",
        "",
        "Lessons pending (no screens yet): 1 course",
        "  w03-c",
        "",
        "Top-level asserts (X10): not checked; Python could not start (see the X10 error).",
        "Code execution: skipped (--no-exec). No code was verified.",
        "3 courses checked · 4 errors · 2 warnings · 1 info",
        "FAILED: fix the errors above.",
      ].join("\n"),
    );
  });

  it("keeps every finding on one line and makes odd file names visible", () => {
    const text = formatReport(
      buildReport(
        1,
        [
          finding({ file: "courses/w02-b/quiz.en.json ", message: "unknown file" }),
          finding({ file: "courses/w02-b/a\u001b[31m\nb", message: "line one\nline two\u0000" }),
        ],
        { status: "skipped" },
        1,
      ),
    );
    expect(text.split("\n").slice(0, 3)).toEqual([
      "w02-b",
      '  ERROR   · F2 · "courses/w02-b/a\\u001b[31m\\nb" · line one\\nline two\\u0000',
      '  ERROR   · F2 · "courses/w02-b/quiz.en.json " · unknown file',
    ]);
  });

  it("orders locations by number, and identical findings stay together", () => {
    const at = (value: string) => finding({ at: value });
    const report = buildReport(
      1,
      [at("/10/code"), at("/2/code"), at("/2/code"), at("/9")],
      { status: "skipped" },
      0,
    );
    expect(report.findings.map((f) => f.at)).toEqual(["/2/code", "/2/code", "/9", "/10/code"]);
  });

  it("says OK when there are no errors", () => {
    expect(
      formatReport(
        buildReport(1, [], { status: "ran", executed: 214, notExecuted: 34, failed: 0 }, 1),
      ),
    ).toBe(
      [
        "Top-level asserts (X10): 1 exercise test checked.",
        "Code execution: 214 executed · 34 not executed (needs runner, or marked not runnable) · 0 failed",
        "1 course checked · 0 errors · 0 warnings · 0 info",
        "OK: no errors.",
      ].join("\n"),
    );
  });
});

describe("validateContent and the command line", () => {
  it("the real content package has no file-level errors", async () => {
    const report = await validateContent({
      root: path.join(repo, "content"),
      exec: false,
      parse: noPython,
    });
    expect(brief(report.findings, "error")).toEqual([]);
  });

  it("exit 0 with warnings only; --json carries the same counts and every finding", async () => {
    const root = tree();
    const text = await cli(["--root", root, "--no-exec"]);
    expect(text.exitCode).toBe(0);
    expect(text.output).toMatch(
      /1 course checked · 0 errors · 6 warnings · 5 info\nOK: no errors\.$/,
    );
    const json = await cli(["--root", root, "--no-exec", "--json"]);
    expect(json.exitCode).toBe(0);
    expect(JSON.parse(json.output)).toMatchObject({
      ok: true,
      courses: 1,
      counts: { error: 0, warning: 6, info: 5 },
      execution: { status: "skipped" },
      // The course's two exercises and the landing exercise in English and Russian.
      testsChecked: 4,
    });
    expect((JSON.parse(json.output) as { findings: unknown[] }).findings).toHaveLength(11);
  });

  it("a trailing space in an exercise's starter adds one info finding (S6) and changes nothing else", async () => {
    const root = tree((dir) => {
      const file = path.join(dir, "screens.en.json");
      const screens = JSON.parse(readFileSync(file, "utf8")) as {
        exercise: { starter: string } | null;
      }[];
      screens[1]!.exercise!.starter = "def triple(n): \n    ...";
      writeFileSync(file, JSON.stringify(screens));
    });
    const text = await cli(["--root", root, "--no-exec"]);
    expect(text.exitCode).toBe(0);
    expect(text.output).toMatch(
      /1 course checked · 0 errors · 6 warnings · 6 info\nOK: no errors\.$/,
    );
    // Information is counted, not listed, in the text report; --json has the finding.
    expect(text.output).not.toContain("S6");
    const json = JSON.parse((await cli(["--root", root, "--no-exec", "--json"])).output) as {
      ok: boolean;
      findings: Finding[];
    };
    expect(json.ok).toBe(true);
    expect(json.findings.filter((f) => f.rule === "S6")).toMatchObject([
      { level: "info", file: `courses/${course}/screens.en.json`, at: "/1/exercise/starter" },
    ]);
  });

  it("X10's parser failing is an error and a non-zero exit, and the report says X10 was not checked", async () => {
    const result = await cli(["--root", tree(), "--no-exec"], async () => {
      throw new Error("Python could not start: no answer within 60 seconds");
    });
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain(
      "ERROR   · X10 · - · the tests could not be parsed with Python, so rule X10 (top-level asserts) did not run: Python could not start: no answer within 60 seconds",
    );
    expect(result.output).toContain(
      "Top-level asserts (X10): not checked; Python could not start (see the X10 error).",
    );
    expect(result.output).toMatch(/1 error · .*\nFAILED: fix the errors above\.$/);
  });

  it("exit 1 when content has an error", async () => {
    const root = tree((dir) => rmSync(path.join(dir, "course.json")));
    const result = await cli(["--root", root, "--no-exec"]);
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain(
      "ERROR   · F3 · courses/w01-fixture-course/course.json · missing",
    );
    expect(result.output).toContain("Code execution: skipped (--no-exec). No code was verified.");
    expect(result.output).toMatch(/FAILED: fix the errors above\.$/);
  });

  it("--course limits the run; an unknown course is an error", async () => {
    expect((await cli(["--root", tree(), "--course", course, "--no-exec"])).exitCode).toBe(0);
    expect((await cli(["--root", tree(), "--course", "../tracks", "--no-exec"])).exitCode).toBe(1);
  });

  it.each([
    [["--bogus"], /could not run: .*--bogus/],
    [["--course", ""], /could not run: --course needs a course id/],
    [["--root", "/nonexistent-content-root"], /could not run: no content tree at \/nonexistent/],
    [["--root", ""], /could not run: --root needs a folder/],
    [["stray"], /could not run: .*stray/],
  ])("exit 2 with one clear line for %j", async (argv, message) => {
    const result = await cli(argv);
    expect(result.exitCode).toBe(2);
    expect(result.output).toMatch(message);
    expect(result.output.split("\n")).toHaveLength(1);
  });

  it("names a broken schema file in one line", async () => {
    const root = tree();
    writeFileSync(path.join(root, "schemas", "quiz.schema.json"), "{ nope");
    const result = await cli(["--root", root]);
    expect(result.exitCode).toBe(2);
    expect(result.output).toMatch(/could not run: cannot load schema .*quiz\.schema\.json: /);
    expect(result.output.split("\n")).toHaveLength(1);
  });

  it("explains a missing or malformed host list in one line", async () => {
    const root = tree();
    const hostsFile = path.join(root, "validation", "hosts.json");
    for (const [content, message] of [
      ["null", /hosts\.json: must contain "hosts"/],
      [
        '{"hosts":{"Docs.Python.org":{"kind":"free-resource"}}}',
        /hosts\.json: "Docs\.Python\.org" is not a host name/,
      ],
      ['{"hosts":{},"hosts":{}}', /repeats the key \/hosts/],
      ["{", /cannot load the host list .*hosts\.json: /],
    ] as const) {
      writeFileSync(hostsFile, content);
      const result = await cli(["--root", root]);
      expect(result.exitCode).toBe(2);
      expect(result.output).toMatch(message);
      expect(result.output.split("\n")).toHaveLength(1);
    }
    rmSync(path.join(root, "validation"), { recursive: true });
    expect((await cli(["--root", root])).output).toMatch(
      /could not run: cannot load the host list /,
    );
  });

  it("a link to a host that is not on the list fails the run", async () => {
    const root = tree((dir) =>
      writeFileSync(
        path.join(dir, "lesson.en.html"),
        '<p><a href="https://example.org/x">x</a></p>',
      ),
    );
    const result = await cli(["--root", root, "--no-exec"]);
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain(
      'ERROR   · U3 · courses/w01-fixture-course/lesson.en.html · "https://example.org/x": host "example.org" is not on the host list',
    );
  });

  it("--help prints usage and exits 0", async () => {
    expect(await cli(["--help"])).toMatchObject({ exitCode: 0 });
    expect((await cli(["-h"])).output).toContain("Usage: pnpm content:validate");
  });

  // Two processes, each starting Python for rule X10 (about a second each, more on a busy runner).
  it("works as a real process, also through a symlinked path", { timeout: 30_000 }, () => {
    const root = tree((dir) => rmSync(path.join(dir, "course.json")));
    const link = path.join(root, "repo-link");
    symlinkSync(repo, link);
    const tsx = path.join(repo, "node_modules/.bin/tsx");
    for (const script of [repo, link].map((base) =>
      path.join(base, "scripts/content/validate.ts"),
    )) {
      let status = 0;
      let stdout = "";
      try {
        stdout = execFileSync(tsx, [script, "--root", root, "--no-exec"], {
          cwd: repo,
          encoding: "utf8",
        });
      } catch (error) {
        ({ status, stdout } = error as { status: number; stdout: string });
      }
      expect(status).toBe(1);
      // The real worker ran: rule X10 checked the fixture's two exercise tests and the
      // landing exercise's, in English and Russian.
      expect(stdout).toContain("Top-level asserts (X10): 4 exercise tests checked.");
      expect(stdout).toContain("FAILED: fix the errors above.");
    }
  });
});
