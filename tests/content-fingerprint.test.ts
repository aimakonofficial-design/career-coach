import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildContent } from "../scripts/content/build";
import { compileCourse } from "@/content/compile";
import type { CompiledPractice, CompiledQuiz, CompiledScreens } from "@/content/compiled";
import { fingerprint } from "@/content/fingerprint";
import type { CourseEntry } from "@/content/tree";
import type { PracticeSource, QuizSource, ScreensSource } from "@/content/types";

const repo = path.resolve(import.meta.dirname, "..");
const fixture = "w01-fixture-course";
const courseOne = "w01-python-that-runs-unattended";
const locales = ["en", "ru", "uz"] as const;
const temps: string[] = [];
afterAll(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const readJson = <T>(file: string) => JSON.parse(readFileSync(file, "utf8")) as T;
const writeJson = (file: string, value: unknown) => writeFileSync(file, JSON.stringify(value));

type Sources = { screens: ScreensSource; practice: PracticeSource; quiz: QuizSource };
/** The fixture's English files, for a test to change one thing in. */
const english = (dir: string): Sources => ({
  screens: readJson(path.join(dir, "screens.en.json")),
  practice: readJson(path.join(dir, "practice.en.json")),
  quiz: readJson(path.join(dir, "quiz.en.json")),
});
const writeAll = (dir: string, locale: string, sources: Partial<Sources>) => {
  for (const [kind, value] of Object.entries(sources))
    writeJson(path.join(dir, `${kind}.${locale}.json`), value);
};

type Hashes = { screens: string[]; tasks: string[]; items: string[] };
/** The fingerprints the build wrote for one course in one locale. */
function hashes(out: string, locale: string, course: string): Hashes {
  const dir = path.join(out, locale, "courses", course);
  const read = <T>(name: string): T | null => {
    try {
      return readJson<T>(path.join(dir, name));
    } catch {
      return null; // a course without screens has no screens.json
    }
  };
  return {
    screens: (read<CompiledScreens>("screens.json")?.screens ?? []).map((s) => s.contentHash),
    tasks: (read<CompiledPractice>("practice.json")?.tasks ?? []).map((t) => t.contentHash),
    items: (read<CompiledQuiz>("quiz.json")?.items ?? []).map((i) => i.contentHash),
  };
}

/** Builds a copy of the fixture tree, changed by `change`, and returns its English fingerprints. */
function built(change?: (dir: string) => void): { out: string; en: Hashes; output: string } {
  const base = mkdtempSync(path.join(tmpdir(), "content-fingerprint-"));
  temps.push(base);
  const root = path.join(base, "content");
  cpSync(path.join(repo, "tests/fixtures/content"), root, { recursive: true });
  cpSync(path.join(repo, "content/schemas"), path.join(root, "schemas"), { recursive: true });
  rmSync(path.join(root, "schemas", "not-executed.json"), { force: true });
  rmSync(path.join(root, "html-cases"), { recursive: true });
  change?.(path.join(root, "courses", fixture));
  const out = path.join(base, ".content");
  const result = buildContent(root, out);
  expect(result.output).toMatch(/^content:build wrote/);
  return { out, en: hashes(out, "en", fixture), output: result.output };
}

/** Which positions differ between two builds, as "screens/1", "tasks/0", "items/9". */
function changed(before: Hashes, after: Hashes): string[] {
  return (["screens", "tasks", "items"] as const).flatMap((kind) => {
    expect(after[kind]).toHaveLength(before[kind].length);
    return before[kind].flatMap((hash, i) => (hash === after[kind][i] ? [] : [`${kind}/${i}`]));
  });
}

const sha16 = (text: string) =>
  createHash("sha256").update(text, "utf8").digest("hex").slice(0, 16);

describe("fingerprint", () => {
  it("is the first 16 lower-case hex characters of the SHA-256 of the length-prefixed parts", () => {
    expect(fingerprint(["ab", "c"])).toBe(sha16("2:ab1:c"));
    expect(fingerprint(["ab", "c"])).toMatch(/^[0-9a-f]{16}$/);
    expect(fingerprint([])).toBe(sha16(""));
    // The length is counted in UTF-8 bytes: "é" is two, "ж" is two, "😀" is four.
    expect(fingerprint(["é", "жж", "😀"])).toBe(sha16("2:é4:жж4:😀"));
  });

  it("cannot be made the same by moving the boundary between parts", () => {
    const variants = [
      ["ab", "c"],
      ["a", "bc"],
      ["abc"],
      ["abc", ""],
      ["", "abc"],
      ["a", "b", "c"],
      // A part that looks like the encoding of two parts is still one part.
      ["2:ab1:c"],
      ["ab1:c"],
      [],
      [""],
    ];
    expect(new Set(variants.map(fingerprint)).size).toBe(variants.length);
  });

  it("changes with any change to the text: nothing is trimmed and line endings are not normalised", () => {
    const variants = ["x = 1", "x = 1\n", "x = 1\r\n", " x = 1", "x = 1 ", "x  = 1", "X = 1"];
    expect(new Set(variants.map((text) => fingerprint([text]))).size).toBe(variants.length);
  });
});

describe("fingerprints in the compiled fixture course", () => {
  let base: ReturnType<typeof built>;
  let source: Sources;
  beforeAll(() => {
    base = built();
    source = english(path.join(repo, "tests/fixtures/content/courses", fixture));
  });

  it("are made from exactly these English fields, in this order", () => {
    const [welcome, doubling, logging, database] = source.screens;
    expect(base.en.screens).toEqual([
      // No exercise: the title and the concept as written in the source (not the sanitised HTML).
      fingerprint([welcome!.title, welcome!.concept]),
      // An exercise: its starter and its tests.
      fingerprint([doubling!.exercise!.starter, doubling!.exercise!.tests!]),
      fingerprint([logging!.exercise!.starter, logging!.exercise!.tests!]),
      // An example but no exercise counts as no exercise.
      fingerprint([database!.title, database!.concept]),
    ]);
    expect(base.en.tasks).toEqual(source.practice.map((t) => fingerprint([t.title, t.starter])));
    expect(base.en.items).toEqual(
      source.quiz.map((item) => fingerprint([Array.isArray(item) ? item[0] : item.code])),
    );
    expect(base.en.items).toHaveLength(10);
    for (const hash of [...base.en.screens, ...base.en.tasks, ...base.en.items])
      expect(hash).toMatch(/^[0-9a-f]{16}$/);
  });

  it("are the same in every locale, with and without a translation, and a changed Russian text changes none", () => {
    // The fixture has English files only: ru and uz fall back to it.
    for (const locale of locales) expect(hashes(base.out, locale, fixture)).toEqual(base.en);

    const translated = built((dir) => {
      const { screens, practice, quiz } = english(dir);
      for (const screen of screens) {
        screen.title = `Перевод: ${screen.title}`;
        screen.concept = "<p>Русский текст.</p>";
        // A comment is the only thing a translation may change in code (rule S2).
        if (screen.exercise) screen.exercise.starter = `# подсказка\n${screen.exercise.starter}`;
      }
      for (const task of practice) {
        task.title = `Задача: ${task.title}`;
        task.starter = `# подсказка\n${task.starter}`;
      }
      for (const item of quiz) if (Array.isArray(item)) item[0] = `Вопрос: ${item[0]}`;
      writeAll(dir, "ru", { screens, practice, quiz });
    });
    expect(translated.output).not.toContain("not used");
    const dir = path.join(translated.out, "ru", "courses", fixture);
    const ruScreens = readJson<CompiledScreens>(path.join(dir, "screens.json"));
    // The Russian text really is used, and still carries the English fingerprint.
    expect(ruScreens).toMatchObject({ sourceLocale: "ru" });
    expect(ruScreens.screens[1]!.title).toBe("Перевод: Doubling a number");
    expect(ruScreens.screens[1]!.exercise!.starter).toContain("# подсказка");
    expect(readJson<CompiledPractice>(path.join(dir, "practice.json")).sourceLocale).toBe("ru");
    expect(readJson<CompiledQuiz>(path.join(dir, "quiz.json")).sourceLocale).toBe("ru");
    for (const locale of locales) expect(hashes(translated.out, locale, fixture)).toEqual(base.en);
  });

  it("a changed starter or test changes that lesson's fingerprint and no other", () => {
    for (const field of ["starter", "tests"] as const) {
      const after = built((dir) => {
        const { screens } = english(dir);
        screens[1]!.exercise![field] += "\n# one more line";
        writeAll(dir, "en", { screens });
      });
      expect(changed(base.en, after.en), field).toEqual(["screens/1"]);
      for (const locale of locales) expect(hashes(after.out, locale, fixture)).toEqual(after.en);
    }
  });

  it("a lesson without an exercise changes with its title or concept; one with an exercise does not", () => {
    for (const field of ["title", "concept"] as const) {
      const after = built((dir) => {
        const { screens } = english(dir);
        for (const screen of screens) screen[field] = screen[field].replace(/\.?(<\/p>)?$/, "!$1");
        writeAll(dir, "en", { screens });
      });
      expect(changed(base.en, after.en), field).toEqual(["screens/0", "screens/3"]);
    }
  });

  it("a practice task changes with its title or starter, a quiz item with its question or code", () => {
    const cases: [string, (s: Sources) => void][] = [
      ["tasks/1", (s) => void (s.practice[1]!.title += "!")],
      ["tasks/2", (s) => void (s.practice[2]!.starter += "\n")],
      ["items/0", (s) => void ((s.quiz[0] as string[])[0] += "?")],
      ["items/6", (s) => void ((s.quiz[6] as { code: string }).code = "print(2 + 2)")],
    ];
    for (const [position, change] of cases) {
      const after = built((dir) => {
        const sources = english(dir);
        change(sources);
        // The output item's answer has to stay true for the file to be valid; it is not hashed.
        if (position === "items/6") (sources.quiz[6] as { answers: string[] }).answers = ["4"];
        writeAll(dir, "en", sources);
      });
      expect(changed(base.en, after.en), position).toEqual([position]);
    }
  });

  it("nothing a learner must not see is in a fingerprint: solutions, notes, answers, explanations", () => {
    const after = built((dir) => {
      const { screens, practice, quiz } = english(dir);
      for (const screen of screens) {
        if (!screen.exercise) continue;
        screen.exercise.solution += "\n# another way";
        screen.exercise.checks += " And more.";
        screen.exercise.instructions[0] += " Now.";
      }
      for (const task of practice) {
        task.checks += " And more.";
        task.task += " Now.";
      }
      for (const item of quiz) {
        if (Array.isArray(item)) {
          item[3] += " Really.";
          item[1][3] += "!";
        } else {
          item.expl += " Really.";
          item.answers.push(`${item.answers[0]} `);
        }
      }
      writeAll(dir, "en", { screens, practice, quiz });
    });
    expect(changed(base.en, after.en)).toEqual([]);
    // The changes did reach the compiled files.
    const dir = path.join(after.out, "en", "courses", fixture);
    expect(readFileSync(path.join(dir, "answers.json"), "utf8")).toContain("# another way");
    expect(readFileSync(path.join(dir, "quiz.json"), "utf8")).toContain("Really.");
    expect(readFileSync(path.join(dir, "practice.json"), "utf8")).toContain("And more.");
  });

  it("a torch exercise's fingerprint is made from its starter only: its tests do not change it", () => {
    const torch = (tests: string) =>
      built((dir) => {
        const { screens } = english(dir);
        screens[2]!.exercise!.runtime = "torch";
        screens[2]!.exercise!.tests = tests;
        writeAll(dir, "en", { screens });
      });
    const first = torch("assert result == 'ok'");
    const second = torch("assert result == 'ok', 'a different, hidden test'");
    const compiled = readJson<CompiledScreens>(
      path.join(second.out, "en", "courses", fixture, "screens.json"),
    );
    expect(compiled.screens[2]!.exercise).toMatchObject({ runtime: "torch" });
    expect(compiled.screens[2]!.exercise!.tests).toContain("a different, hidden test");
    expect(second.en).toEqual(first.en);
    expect(first.en.screens[2]).toBe(fingerprint([source.screens[2]!.exercise!.starter]));
    // The same exercise run in the browser is fingerprinted with its tests, so it differs.
    expect(changed(base.en, first.en)).toEqual(["screens/2"]);
    // And the starter still counts.
    const other = built((dir) => {
      const { screens } = english(dir);
      screens[2]!.exercise!.runtime = "torch";
      screens[2]!.exercise!.starter = "result = None";
      writeAll(dir, "en", { screens });
    });
    expect(changed(first.en, other.en)).toEqual(["screens/2"]);
  });

  it("refuses to compile a translation that has a piece English does not have", () => {
    // The build never gets here: such a file breaks S2 or P1 and is left out first.
    const entry: CourseEntry = {
      id: fixture,
      course: readJson(path.join(repo, "tests/fixtures/content/courses", fixture, "course.json")),
      screens: { en: source.screens, ru: [...source.screens, source.screens[0]!] },
      practice: { en: source.practice },
      quiz: { en: source.quiz },
      lessonHtml: {},
    };
    expect(() => compileCourse(entry, "ru")).toThrow(
      `${fixture}: screens.ru has an item 5 that English does not have, so it has no fingerprint`,
    );
    expect(compileCourse(entry, "en")?.screens?.screens).toHaveLength(4);
    entry.screens = { en: source.screens };
    entry.practice.uz = [...source.practice, source.practice[0]!];
    expect(() => compileCourse(entry, "uz")).toThrow("practice.uz has an item 4");
  });
});

describe("fingerprints in the real content", () => {
  let out: string;
  let courses: string[];
  beforeAll(() => {
    const base = mkdtempSync(path.join(tmpdir(), "content-fingerprint-real-"));
    temps.push(base);
    out = path.join(base, ".content");
    expect(buildContent(path.join(repo, "content"), out)).toMatchObject({ ok: true });
    courses = readdirSync(path.join(out, "en", "courses")).sort();
  }, 120_000);

  it("are the same in en, ru and uz for every screen, task and quiz item of every course", () => {
    expect(courses.length).toBeGreaterThan(60);
    let pieces = 0;
    for (const course of courses) {
      const en = hashes(out, "en", course);
      for (const hash of [...en.screens, ...en.tasks, ...en.items]) {
        expect(hash, course).toMatch(/^[0-9a-f]{16}$/);
        pieces += 1;
      }
      expect(en.items, course).toHaveLength(10);
      expect(en.tasks.length, course).toBeGreaterThan(0);
      for (const locale of ["ru", "uz"]) expect(hashes(out, locale, course), course).toEqual(en);
    }
    expect(pieces).toBeGreaterThan(62 * 13);
  });

  it("Course 1: Russian is a real translation, the values come from the English source, and no two lessons share one", () => {
    const dir = path.join(repo, "content/courses", courseOne);
    const ru = readJson<CompiledScreens>(path.join(out, "ru/courses", courseOne, "screens.json"));
    expect(ru.sourceLocale).toBe("ru");
    const screens = readJson<ScreensSource>(path.join(dir, "screens.en.json"));
    const expected = screens.map((screen) =>
      screen.exercise
        ? fingerprint([screen.exercise.starter, screen.exercise.tests!])
        : fingerprint([screen.title, screen.concept]),
    );
    expect(ru.screens.map((screen) => screen.contentHash)).toEqual(expected);
    expect(expected).toHaveLength(11);
    expect(new Set(expected).size).toBe(11);
    const { tasks, items } = hashes(out, "ru", courseOne);
    expect(new Set(tasks).size).toBe(tasks.length);
    expect(new Set(items).size).toBe(10);
    // Never in the file that holds nothing but solutions and notes, nor in course.json.
    for (const name of ["answers.json", "course.json", "reference.json"])
      expect(readFileSync(path.join(out, "en/courses", courseOne, name), "utf8")).not.toContain(
        "contentHash",
      );
  });
});
