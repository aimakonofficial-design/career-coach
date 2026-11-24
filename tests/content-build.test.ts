import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildContent, stableJson } from "../scripts/content/build";
import type { CompiledCourse, CompiledScreens } from "@/content/compiled";

const repo = path.resolve(import.meta.dirname, "..");
const course = "w01-fixture-course";
const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tree(change?: (courseDir: string, root: string) => void): { root: string; out: string } {
  const base = mkdtempSync(path.join(tmpdir(), "content-build-"));
  temps.push(base);
  const root = path.join(base, "content");
  cpSync(path.join(repo, "tests/fixtures/content"), root, { recursive: true });
  cpSync(path.join(repo, "content/schemas"), path.join(root, "schemas"), { recursive: true });
  rmSync(path.join(root, "schemas", "not-executed.json"), { force: true });
  rmSync(path.join(root, "html-cases"), { recursive: true });
  change?.(path.join(root, "courses", course), root);
  return { root, out: path.join(base, ".content") };
}
const readJson = <T>(file: string) => JSON.parse(readFileSync(file, "utf8")) as T;
const allFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .sort();

describe("content:build", () => {
  it("writes the same bytes every time, and nothing a learner must not get in screens.json", () => {
    const { root, out } = tree();
    const first = buildContent(root, out);
    expect(first).toMatchObject({ ok: true });
    const files = allFiles(out);
    const snapshot = files.map((file) => readFileSync(path.join(out, file), "utf8"));
    expect(buildContent(root, out).files).toBe(first.files);
    expect(allFiles(out).map((file) => readFileSync(path.join(out, file), "utf8"))).toEqual(
      snapshot,
    );

    // A second copy of the same content, in another folder, gives the same bytes too:
    // nothing depends on where the content is or when it was built. That includes the
    // fingerprints: one on every screen (null without an exercise) and every task, and one
    // for every quiz item in the list beside the items (plan item CF2).
    const copy = tree();
    expect(buildContent(copy.root, copy.out)).toMatchObject({ ok: true, files: first.files });
    expect(allFiles(copy.out)).toEqual(files);
    expect(
      allFiles(copy.out).map((file) => readFileSync(path.join(copy.out, file), "utf8")),
    ).toEqual(snapshot);
    const hashed = files.filter((file) => /\/(screens|quiz|practice)\.json$/.test(file));
    expect(hashed).toHaveLength(9);
    for (const file of hashed) {
      const text = snapshot[files.indexOf(file)]!;
      const pieces = text.match(/^ {6}"(n|kind|checks)": /gm)!.length;
      const onPieces = text.match(/^ {6}"contentHash": ("[0-9a-f]{16}"|null),?$/gm) ?? [];
      if (!file.endsWith("/quiz.json")) {
        expect(onPieces, file).toHaveLength(pieces);
        // The fixture's four lessons: two with an exercise, two without.
        const none = onPieces.filter((line) => line.includes("null"));
        expect(none, file).toHaveLength(file.endsWith("/screens.json") ? 2 : 0);
        continue;
      }
      expect(onPieces, file).toHaveLength(0);
      const { itemHashes } = JSON.parse(text) as { itemHashes: string[] };
      expect(itemHashes, file).toHaveLength(pieces);
      for (const hash of itemHashes) expect(hash, file).toMatch(/^[0-9a-f]{16}$/);
    }

    expect(files).toContain("manifest.json");
    expect(files).toContain("tracks/fixture.json");
    for (const locale of ["en", "ru", "uz"]) {
      for (const name of ["course", "screens", "answers", "quiz", "practice", "reference"]) {
        expect(files).toContain(`${locale}/courses/${course}/${name}.json`);
      }
      const screens = readFileSync(
        path.join(out, locale, "courses", course, "screens.json"),
        "utf8",
      );
      expect(screens).not.toContain("return n * 3"); // the solution
      expect(screens).not.toContain("solution");
      expect(screens).not.toContain("triple(2) is 6"); // the tutor's notes
      expect(screens).toContain("assert triple(2) == 6"); // hidden tests do reach the browser
    }
    const answers = readFileSync(path.join(out, "en", "courses", course, "answers.json"), "utf8");
    expect(answers).toContain("return n * 3");
  });

  it("falls back to English per file and per field, and says which language the text is in", () => {
    const { root, out } = tree();
    buildContent(root, out);
    const read = <T>(locale: string, name: string) =>
      readJson<T>(path.join(out, locale, "courses", course, `${name}.json`));

    const ru = read<CompiledCourse>("ru", "course");
    expect(ru).toMatchObject({
      locale: "ru",
      sourceLocale: "ru",
      // Each field says which language it is in, so a page can put the notice on that field.
      fieldLocales: { title: "ru", project: "en" },
      title: "Тестовый курс",
      // The Russian project checklist is missing (null), so the English one is shown.
      project: { deliverables: ["Repository link"] },
      has: { screens: true, quiz: true, practice: true, reference: true },
    });
    expect(ru.lessons).toHaveLength(4);
    expect(read<CompiledCourse>("uz", "course")).toMatchObject({
      locale: "uz",
      sourceLocale: "en",
      fieldLocales: { title: "en", goal: "en", deliverables: "en", project: "en" },
      title: "Fixture course",
      project: { deliverables: ["Repository link"] },
    });
    expect(read<CompiledScreens>("ru", "screens")).toMatchObject({
      locale: "ru",
      sourceLocale: "en",
    });
    expect(read<CompiledScreens>("en", "screens")).toMatchObject({
      locale: "en",
      sourceLocale: "en",
    });
  });

  it("uses a translation when it is valid; tests still come from English; test messages are carried", () => {
    type Screen = { title: string; exercise: Record<string, unknown> | null };
    const { root, out } = tree((dir) => {
      const screens = readJson<Screen[]>(path.join(dir, "screens.en.json"));
      screens[1]!.exercise!.tests = 'assert triple(2) == 6, "must be 6"';
      writeFileSync(path.join(dir, "screens.en.json"), JSON.stringify(screens));
      screens[1]!.title = "Удвоение числа";
      // A comment is the only thing a translation may change in code (rule S2).
      screens[1]!.exercise!.tests = `# проверка\n${String(screens[1]!.exercise!.tests)}`;
      screens[1]!.exercise!.test_messages = { "must be 6": "должно быть 6" };
      writeFileSync(path.join(dir, "screens.ru.json"), JSON.stringify(screens));
    });
    const result = buildContent(root, out);
    expect(result).toMatchObject({ ok: true });
    expect(result.output).not.toContain("not used");
    const ru = readJson<CompiledScreens>(path.join(out, "ru", "courses", course, "screens.json"));
    expect(ru).toMatchObject({ sourceLocale: "ru" });
    expect(ru.screens[1]).toMatchObject({
      n: 2,
      title: "Удвоение числа",
      exercise: {
        tests: 'assert triple(2) == 6, "must be 6"',
        testMessages: { "must be 6": "должно быть 6" },
        runtime: "pyodide",
      },
    });
  });

  it("a translated file with an error is left out, with a note; English is shown instead", () => {
    const { root, out } = tree((dir) => writeFileSync(path.join(dir, "screens.ru.json"), "[]"));
    const result = buildContent(root, out);
    expect(result.ok).toBe(true);
    expect(result.output).toMatch(
      new RegExp(`not used, has errors \\([A-Z]\\d+\\): courses/${course}/screens\\.ru\\.json`),
    );
    expect(
      readJson<CompiledScreens>(path.join(out, "ru", "courses", course, "screens.json"))
        .sourceLocale,
    ).toBe("en");
  });

  it("never emits HTML the validator rejects: a translated lesson with an H1 error is left out", () => {
    // Containment of rendered HTML holds only for validator-clean input (decision 0009).
    const { root, out } = tree((dir) => {
      const english = readFileSync(path.join(dir, "lesson.en.html"), "utf8");
      writeFileSync(path.join(dir, "lesson.ru.html"), `${english}<script>alert(1)</script>`);
    });
    const result = buildContent(root, out);
    expect(result.ok).toBe(true);
    expect(result.output).toContain(`not used, has errors (H1): courses/${course}/lesson.ru.html`);
    const read = (locale: string) =>
      readJson<{ html: string; sourceLocale: string }>(
        path.join(out, locale, "courses", course, "reference.json"),
      );
    expect(read("ru")).toEqual(read("en"));
    expect(read("ru").sourceLocale).toBe("en");
    // And an English lesson with an H1 error stops the build.
    const broken = tree((dir) =>
      writeFileSync(path.join(dir, "lesson.en.html"), "<p>a</p><script>x</script>"),
    );
    expect(buildContent(broken.root, broken.out).output).toMatch(
      /H1 · courses\/.*lesson\.en\.html/,
    );
  });

  it("an error in an English file stops the build; a previous build stays as it was", () => {
    const { root, out } = tree();
    expect(buildContent(root, out).ok).toBe(true);
    const before = allFiles(out).map((file) => readFileSync(path.join(out, file), "utf8"));
    writeFileSync(path.join(root, "courses", course, "quiz.en.json"), "[]");
    const result = buildContent(root, out);
    expect(result).toMatchObject({ ok: false, files: 0 });
    expect(result.output).toMatch(/^content:build stopped: \d+ error\(s\)\./);
    expect(result.output).toContain(`F2 · courses/${course}/quiz.en.json`);
    expect(allFiles(out).map((file) => readFileSync(path.join(out, file), "utf8"))).toEqual(before);

    const fresh = tree((dir) => writeFileSync(path.join(dir, "quiz.en.json"), "[]"));
    expect(buildContent(fresh.root, fresh.out).ok).toBe(false);
    expect(() => allFiles(fresh.out)).toThrow();
  });

  it("refuses a course with a bad deliverable id, and stops on any list that gives no checklist (plan item DK1)", () => {
    const setId = (dir: string, id: string) => {
      const file = path.join(dir, "course.json");
      const source = readJson<{ deliverables: Record<string, { id: string }[]> }>(file);
      for (const list of Object.values(source.deliverables)) list[0]!.id = id;
      writeFileSync(file, JSON.stringify(source));
    };
    const bad = tree((dir) => setId(dir, "constructor"));
    const refused = buildContent(bad.root, bad.out);
    expect(refused).toMatchObject({ ok: false, files: 0 });
    expect(refused.output).toContain(
      `F2 · courses/${course}/course.json · must contain a digit (d01, not a bare word)`,
    );
    // With the schema's id rules taken away, the build's own check still stops it.
    const loose = tree((dir, root) => {
      setId(dir, "Not An Id");
      const file = path.join(root, "schemas", "course.schema.json");
      const schema = readJson<{ $defs: Record<string, unknown> }>(file);
      schema.$defs.deliverableId = { type: "string" };
      writeFileSync(file, JSON.stringify(schema));
    });
    const stopped = buildContent(loose.root, loose.out);
    expect(stopped).toMatchObject({ ok: false, files: 0 });
    expect(stopped.output).toMatch(
      /^content:build stopped: 2 deliverable list\(s\) give no project checklist/,
    );
    expect(stopped.output).toContain(`  ${course} · deliverables.en: the ids give no checklist`);
    expect(stopped.output).toContain(`  ${course} · deliverables.ru: the ids give no checklist`);
    expect(() => allFiles(loose.out)).toThrow();
  });

  it("carries the link checker's results over a rebuild", () => {
    const { root, out } = tree();
    expect(buildContent(root, out).ok).toBe(true);
    writeFileSync(path.join(out, "link-status.json"), '{"checkedAt":"2026-11-20T00:00:00.000Z"}\n');
    const result = buildContent(root, out);
    expect(result).toMatchObject({ ok: true });
    expect(readFileSync(path.join(out, "link-status.json"), "utf8")).toBe(
      '{"checkedAt":"2026-11-20T00:00:00.000Z"}\n',
    );
    // It is not one of the compiled files.
    expect(result.files).toBe(
      buildContent(tree().root, path.join(path.dirname(out), "other")).files,
    );
  });

  it("refuses an output folder it did not write, the content folder and the current folder", () => {
    const { root, out } = tree();
    mkdirSync(out);
    writeFileSync(path.join(out, "thesis.docx"), "years of work");
    for (const [target, cwd, why] of [
      [out, process.cwd(), "holds files that no build wrote"],
      [root, process.cwd(), "is the content directory"],
      [path.dirname(root), process.cwd(), "is the content directory or contains it"],
      [path.join(root, "built"), process.cwd(), "inside the content directory"],
      [path.join(path.dirname(root), "x"), path.join(path.dirname(root), "x"), "current directory"],
    ] as const) {
      const result = buildContent(root, target, cwd);
      expect(result, target).toMatchObject({ ok: false, files: 0 });
      expect(result.output).toContain(`content:build will not write to ${target}: it`);
      expect(result.output).toContain(why);
    }
    expect(readFileSync(path.join(out, "thesis.docx"), "utf8")).toBe("years of work");
    expect(allFiles(root).length).toBeGreaterThan(5);
  });

  it("quiz, practice, track and manifest carry what the server needs, in track order", () => {
    const { root, out } = tree();
    buildContent(root, out);
    const dir = path.join(out, "en", "courses", course);
    const quiz = readJson<{ items: Record<string, unknown>[] }>(path.join(dir, "quiz.json"));
    expect(quiz.items.map((item) => item.kind)).toContain("choice");
    expect(quiz.items.find((item) => item.kind === "choice")).toHaveProperty("correctIndex");
    expect(quiz.items.find((item) => item.kind === "output")).toHaveProperty("answers");
    const practice = readJson<{ tasks: object[] }>(path.join(dir, "practice.json"));
    // `contentHash` is the task's fingerprint (plan item CF1, tests/content-fingerprint.test.ts).
    expect(Object.keys(practice.tasks[0]!).sort()).toEqual([
      "checks",
      "contentHash",
      "starter",
      "task",
      "title",
    ]);
    expect(readJson(path.join(out, "manifest.json"))).toEqual({
      courses: [course],
      tracks: ["fixture"],
      locales: ["en", "ru", "uz"],
    });
    expect(readJson(path.join(out, "tracks", "fixture.json"))).toMatchObject({
      id: "fixture",
      phases: [{ courses: [course] }],
    });
  });

  it("stableJson sorts keys at every level and ends with a newline", () => {
    expect(stableJson({ b: 1, a: [{ d: 1, c: 2 }] })).toBe(
      '{\n  "a": [\n    {\n      "c": 2,\n      "d": 1\n    }\n  ],\n  "b": 1\n}\n',
    );
  });
});
