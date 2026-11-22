import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildContent } from "../scripts/content/build";
import { compileCourse } from "@/content/compile";
import type { CompiledPractice, CompiledQuiz, CompiledScreens } from "@/content/compiled";
import {
  fingerprint,
  practiceFingerprint,
  quizItemFingerprint,
  screenFingerprint,
} from "@/content/fingerprint";
import type { CourseEntry } from "@/content/tree";
import type {
  ExerciseSource,
  PracticeSource,
  QuizItemSource,
  QuizMultipleChoiceSource,
  QuizOutputSource,
  QuizSource,
  ScreenSource,
  ScreensSource,
} from "@/content/types";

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

/** A lesson without an exercise has no fingerprint: `null` (decision 0012). */
type Hashes = { screens: (string | null)[]; tasks: string[]; items: string[] };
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
    // A quiz item's fingerprint is not on the item: it is in a list beside the items.
    items: read<CompiledQuiz>("quiz.json")?.itemHashes ?? [],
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

/** The rule of decision 0012, written out here so the test does not lean on the code under test. */
const lessonHash = (exercise: ExerciseSource) =>
  fingerprint([
    ...["tests", exercise.tests!],
    ...["solution", exercise.solution],
    ...["starter", exercise.starter],
  ]);
const itemHash = (item: QuizItemSource) =>
  Array.isArray(item)
    ? fingerprint(["choice", "options", "4", ...item[1], "correctIndex", String(item[2])])
    : fingerprint([
        "output",
        "code",
        item.code,
        "answers",
        `${item.answers.length}`,
        ...item.answers,
      ]);
const choiceAt = (s: Sources, i: number) => s.quiz[i] as QuizMultipleChoiceSource;
const outputAt = (s: Sources, i: number) => s.quiz[i] as QuizOutputSource;

describe("fingerprints in the compiled fixture course", () => {
  let base: ReturnType<typeof built>;
  let source: Sources;
  beforeAll(() => {
    base = built();
    source = english(path.join(repo, "tests/fixtures/content/courses", fixture));
  });

  it("are made from exactly these English fields, in this order", () => {
    const [, doubling, logging] = source.screens;
    expect(base.en.screens).toEqual([
      // No exercise: no fingerprint.
      null,
      // An exercise: its tests, its solution and its starter, each after its name.
      lessonHash(doubling!.exercise!),
      lessonHash(logging!.exercise!),
      // An example but no exercise counts as no exercise.
      null,
    ]);
    expect(base.en.tasks).toEqual(source.practice.map((t) => fingerprint([t.title, t.starter])));
    // A choice item: its options and its correct index. An output item: its code and answers.
    expect(base.en.items).toEqual(source.quiz.map(itemHash));
    expect(base.en.items).toHaveLength(10);
    for (const hash of [...base.en.screens, ...base.en.tasks, ...base.en.items])
      if (hash !== null) expect(hash).toMatch(/^[0-9a-f]{16}$/);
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
        if (!screen.exercise) continue;
        screen.exercise.starter = `# подсказка\n${screen.exercise.starter}`;
        screen.exercise.solution = `# решение\n${screen.exercise.solution}`;
        screen.exercise.instructions[0] += " По-русски.";
        screen.exercise.checks += " По-русски.";
      }
      for (const task of practice) {
        task.title = `Задача: ${task.title}`;
        task.starter = `# подсказка\n${task.starter}`;
      }
      for (const item of quiz) {
        if (Array.isArray(item)) {
          item[0] = `Вопрос: ${item[0]}`;
          item[1][0] = `Ответ: ${item[1][0]}`;
          item[3] = `Объяснение: ${item[3]}`;
        } else {
          item.expl = `Объяснение: ${item.expl}`;
        }
      }
      writeAll(dir, "ru", { screens, practice, quiz });
    });
    expect(translated.output).not.toContain("not used");
    const dir = path.join(translated.out, "ru", "courses", fixture);
    const ruScreens = readJson<CompiledScreens>(path.join(dir, "screens.json"));
    // The Russian text really is used, and still carries the English fingerprint.
    expect(ruScreens).toMatchObject({ sourceLocale: "ru" });
    expect(ruScreens.screens[1]!.title).toBe("Перевод: Doubling a number");
    expect(ruScreens.screens[1]!.exercise!.starter).toContain("# подсказка");
    expect(readFileSync(path.join(dir, "answers.json"), "utf8")).toContain("# решение");
    expect(readJson<CompiledPractice>(path.join(dir, "practice.json")).sourceLocale).toBe("ru");
    const ruQuiz = readJson<CompiledQuiz>(path.join(dir, "quiz.json"));
    expect(ruQuiz.sourceLocale).toBe("ru");
    expect(ruQuiz.items[0]).toMatchObject({
      options: ["Ответ: Hands a value back", "Prints a value", "Stops Python", "Imports a module"],
    });
    for (const locale of locales) expect(hashes(translated.out, locale, fixture)).toEqual(base.en);
  });

  it("a changed test, solution or starter changes that lesson's fingerprint and no other", () => {
    for (const field of ["tests", "solution", "starter"] as const) {
      const after = built((dir) => {
        const { screens } = english(dir);
        screens[1]!.exercise![field] += "\n# one more line";
        writeAll(dir, "en", { screens });
      });
      expect(changed(base.en, after.en), field).toEqual(["screens/1"]);
      for (const locale of locales) expect(hashes(after.out, locale, fixture)).toEqual(after.en);
    }
  });

  it("a changed title, concept, hook, example, instructions or `checks` text changes no fingerprint", () => {
    const after = built((dir) => {
      const { screens } = english(dir);
      for (const screen of screens) {
        screen.title += "!";
        screen.concept = screen.concept.replace(/(<\/p>)?$/, " More.$1");
        screen.hook = "A new hook.";
        if (screen.example) {
          screen.example.code += "\n# a comment";
          screen.example.explain[0] += " Now.";
        }
        if (screen.exercise) {
          screen.exercise.instructions[0] += " Now.";
          screen.exercise.instructions.push("One more step.");
          screen.exercise.checks += " And more.";
        }
      }
      writeAll(dir, "en", { screens });
    });
    expect(changed(base.en, after.en)).toEqual([]);
    // The changes did reach the compiled files.
    const dir = path.join(after.out, "en", "courses", fixture);
    const compiled = readJson<CompiledScreens>(path.join(dir, "screens.json")).screens;
    expect(compiled[1]).toMatchObject({ title: "Doubling a number!", hook: "A new hook." });
    expect(compiled[1]!.example!.code).toContain("# a comment");
    expect(compiled[1]!.exercise!.instructionsHtml).toHaveLength(2);
    expect(readFileSync(path.join(dir, "answers.json"), "utf8")).toContain("And more.");
  });

  it("a lesson without an exercise has no fingerprint, whatever is edited: the key is there and holds null", () => {
    expect([base.en.screens[0], base.en.screens[3]]).toEqual([null, null]);
    const after = built((dir) => {
      const { screens } = english(dir);
      for (const n of [0, 3]) {
        screens[n]!.title = "Another title";
        screens[n]!.concept = "<p>Another concept altogether.</p>";
        screens[n]!.hook = "Another hook.";
      }
      screens[3]!.example!.code = "print('something else')";
      screens[3]!.example!.explain = ["Something else."];
      writeAll(dir, "en", { screens });
    });
    expect(after.en).toEqual(base.en);
    for (const locale of locales) {
      const file = path.join(after.out, locale, "courses", fixture, "screens.json");
      const compiled = readJson<{ screens: object[] }>(file).screens;
      expect(compiled[0]).toMatchObject({ title: "Another title", contentHash: null });
      for (const screen of compiled) expect(Object.keys(screen)).toContain("contentHash");
    }
  });

  it("a practice task changes with its title or starter, as before, and not with its task text or notes", () => {
    const cases: [string[], (s: Sources) => void][] = [
      [["tasks/1"], (s) => void (s.practice[1]!.title += "!")],
      [["tasks/2"], (s) => void (s.practice[2]!.starter += "\n")],
      [[], (s) => void (s.practice[0]!.task += " Now.")],
      [[], (s) => void (s.practice[0]!.checks += " And more.")],
    ];
    for (const [positions, change] of cases) {
      const after = built((dir) => {
        const sources = english(dir);
        change(sources);
        writeAll(dir, "en", sources);
      });
      expect(changed(base.en, after.en)).toEqual(positions);
    }
  });

  it("a quiz item changes with its code, an answer, an option or its correct index, and no other item does", () => {
    const cases: [string, (s: Sources) => void][] = [
      ["items/6", (s) => void (outputAt(s, 6).code = "print(4 - 2)")],
      ["items/7", (s) => void (outputAt(s, 7).answers[0] = "aa ")],
      ["items/8", (s) => void outputAt(s, 8).answers.push("1.0")],
      ["items/9", (s) => void outputAt(s, 9).answers.reverse()],
      ["items/0", (s) => void (choiceAt(s, 0)[1][3] += "!")],
      ["items/1", (s) => void (choiceAt(s, 1)[2] = 2)],
      // The same four options in another order, the correct one still first.
      ["items/4", (s) => void choiceAt(s, 4)[1].splice(1, 3, "[]", "None", "1")],
    ];
    for (const [position, change] of cases) {
      const after = built((dir) => {
        const sources = english(dir);
        change(sources);
        writeAll(dir, "en", sources);
      });
      expect(changed(base.en, after.en), position).toEqual([position]);
      for (const locale of locales) expect(hashes(after.out, locale, fixture)).toEqual(after.en);
    }
  });

  it("a quiz item does not change with its wording or its explanation", () => {
    const after = built((dir) => {
      const { quiz } = english(dir);
      for (const item of quiz) {
        if (Array.isArray(item)) {
          item[0] = `Put another way: ${item[0]}`;
          item[3] += " Really.";
        } else {
          item.expl += " Really.";
        }
      }
      writeAll(dir, "en", { quiz });
    });
    expect(changed(base.en, after.en)).toEqual([]);
    const text = readFileSync(path.join(after.out, "en", "courses", fixture, "quiz.json"), "utf8");
    expect(text).toContain("Put another way: What is 2 * 3?");
    expect(text).toContain("Really.");
  });

  it("a quiz item holds no fingerprint: the values are in `itemHashes`, beside the items and in their order", () => {
    for (const locale of locales) {
      const file = path.join(base.out, locale, "courses", fixture, "quiz.json");
      const quiz = readJson<Record<string, unknown> & { items: Record<string, unknown>[] }>(file);
      expect(Object.keys(quiz).sort()).toEqual(["itemHashes", "items", "locale", "sourceLocale"]);
      expect(quiz.itemHashes).toEqual(base.en.items);
      expect(quiz.items).toHaveLength(10);
      for (const item of quiz.items) {
        expect(Object.keys(item).sort()).toEqual(
          item.kind === "choice"
            ? ["correctIndex", "explanation", "kind", "options", "question"]
            : ["answers", "code", "explanation", "kind"],
        );
        for (const value of Object.values(item))
          for (const hash of base.en.items) expect(JSON.stringify(value)).not.toContain(hash);
      }
    }
  });

  it("a torch exercise is fingerprinted like any other: a changed test changes it (CF1's opposite rule, reversed deliberately by decision 0012)", () => {
    const torch = (change?: (exercise: ExerciseSource) => void) =>
      built((dir) => {
        const { screens } = english(dir);
        screens[2]!.exercise!.runtime = "torch";
        change?.(screens[2]!.exercise!);
        writeAll(dir, "en", { screens });
      });
    const first = torch();
    const compiled = readJson<CompiledScreens>(
      path.join(first.out, "en", "courses", fixture, "screens.json"),
    );
    expect(compiled.screens[2]!.exercise).toMatchObject({ runtime: "torch" });
    // The runtime is not part of the fingerprint: the three fields are.
    expect(first.en).toEqual(base.en);
    expect(first.en.screens[2]).toBe(lessonHash(source.screens[2]!.exercise!));
    for (const field of ["tests", "solution", "starter"] as const) {
      const other = torch((exercise) => void (exercise[field] += "\n# a different, hidden line"));
      expect(changed(first.en, other.en), field).toEqual(["screens/2"]);
    }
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

describe("two different sources never give one fingerprint", () => {
  const exercise: ExerciseSource = {
    instructions: ["Do it."],
    starter: "x = ...",
    solution: "x = 1",
    tests: "assert x == 1",
    checks: "x is 1.",
  };
  const screen = (change: Partial<ExerciseSource>): ScreenSource => ({
    title: "T",
    concept: "<p>C</p>",
    example: null,
    exercise: { ...exercise, ...change },
  });
  const distinct = (values: (string | null)[]) => {
    for (const value of values) expect(value).toMatch(/^[0-9a-f]{16}$/);
    expect(new Set(values).size).toBe(values.length);
  };

  it("a lesson: text moved from one field to the next, fields swapped, and absent tests against empty tests", () => {
    const withoutTests: ExerciseSource = { ...exercise };
    delete withoutTests.tests;
    distinct([
      screenFingerprint(screen({})),
      // The same text overall, with the boundary between two fields moved.
      screenFingerprint(screen({ tests: "assert x == 1\nx = 1", solution: "" })),
      screenFingerprint(screen({ tests: "", solution: "assert x == 1\nx = 1" })),
      screenFingerprint(screen({ solution: "x = 1\nx = ...", starter: "" })),
      screenFingerprint(screen({ solution: "x = ...", starter: "x = 1" })),
      screenFingerprint(screen({ tests: "x = 1", solution: "assert x == 1" })),
      // Empty tests are not absent tests (absent is validator error S3 and stops the build).
      screenFingerprint(screen({ tests: "" })),
      screenFingerprint({ ...screen({}), exercise: withoutTests }),
      // Absent tests with a solution that reads like the name and text of a tests field.
      screenFingerprint({ ...screen({}), exercise: { ...withoutTests, solution: "tests" } }),
      screenFingerprint(screen({ tests: "solution", solution: "x = 1" })),
    ]);
    expect(screenFingerprint({ ...screen({}), exercise: null })).toBeNull();
    // Nothing but the three fields: not the runtime, the notes or the instructions.
    expect(
      screenFingerprint(screen({ runtime: "torch", checks: "Other.", instructions: [] })),
    ).toBe(screenFingerprint(screen({})));
  });

  it("a quiz item: an answer split in two, an option moved, a choice item against an output item", () => {
    const output = (code: string, answers: string[]): QuizOutputSource => ({
      t: "out",
      code,
      answers: answers as QuizOutputSource["answers"],
      expl: "E",
    });
    const choice = (options: string[], index: number): QuizMultipleChoiceSource => [
      "Q",
      options as QuizMultipleChoiceSource[1],
      index as QuizMultipleChoiceSource[2],
      "E",
    ];
    distinct([
      quizItemFingerprint(output("print(12)", ["12"])),
      quizItemFingerprint(output("print(12)", ["1", "2"])),
      quizItemFingerprint(output("print(12)", ["12", ""])),
      quizItemFingerprint(output("print(12)12", [""])),
      quizItemFingerprint(output("print(12)", ["12", "12"])),
      quizItemFingerprint(output("", ["print(12)", "12"])),
      // An output item whose code and answers are a choice item's options and index.
      quizItemFingerprint(output("a", ["b", "c", "d", "0"])),
      quizItemFingerprint(choice(["a", "b", "c", "d"], 0)),
      quizItemFingerprint(choice(["a", "b", "c", "d"], 1)),
      quizItemFingerprint(choice(["b", "a", "c", "d"], 0)),
      quizItemFingerprint(choice(["ab", "", "c", "d"], 0)),
      quizItemFingerprint(choice(["a", "b", "c", "d0"], 0)),
    ]);
    // The wording and the explanation are not part of it.
    const reworded: QuizMultipleChoiceSource = ["Other?", ["a", "b", "c", "d"], 0, "Other."];
    expect(quizItemFingerprint(reworded)).toBe(
      quizItemFingerprint(choice(["a", "b", "c", "d"], 0)),
    );
    expect(quizItemFingerprint({ ...output("print(12)", ["12"]), expl: "Other." })).toBe(
      quizItemFingerprint(output("print(12)", ["12"])),
    );
    expect(practiceFingerprint({ title: "T", task: "x", starter: "s", checks: "y" })).toBe(
      fingerprint(["T", "s"]),
    );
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

  it("are the same in en, ru and uz for every screen, task and quiz item of every course; a lesson has one exactly when it has an exercise", () => {
    expect(courses.length).toBeGreaterThan(60);
    let pieces = 0;
    let lessons = 0;
    for (const course of courses) {
      const en = hashes(out, "en", course);
      for (const hash of [...en.screens, ...en.tasks, ...en.items]) {
        if (hash === null) continue;
        expect(hash, course).toMatch(/^[0-9a-f]{16}$/);
        pieces += 1;
      }
      expect(en.items, course).toHaveLength(10);
      expect(en.tasks.length, course).toBeGreaterThan(0);
      for (const locale of ["ru", "uz"]) expect(hashes(out, locale, course), course).toEqual(en);
      const file = path.join(repo, "content/courses", course, "screens.en.json");
      if (en.screens.length === 0) continue;
      const screens = readJson<ScreensSource>(file);
      expect(en.screens.map((hash) => hash !== null)).toEqual(
        screens.map((screen) => screen.exercise !== null),
      );
      lessons += en.screens.filter((hash) => hash !== null).length;
    }
    expect(lessons).toBeGreaterThan(0);
    expect(pieces).toBeGreaterThan(62 * 11 + lessons - 1);
  });

  it("Course 1: Russian is a real translation, the values come from the English source, and no two lessons or tasks share one", () => {
    const dir = path.join(repo, "content/courses", courseOne);
    const ru = readJson<CompiledScreens>(path.join(out, "ru/courses", courseOne, "screens.json"));
    expect(ru.sourceLocale).toBe("ru");
    const screens = readJson<ScreensSource>(path.join(dir, "screens.en.json"));
    const expected = screens.map((screen) =>
      screen.exercise ? lessonHash(screen.exercise) : null,
    );
    expect(ru.screens.map((screen) => screen.contentHash)).toEqual(expected);
    expect(expected).toHaveLength(11);
    const withExercise = expected.filter((hash) => hash !== null);
    expect(withExercise).toHaveLength(9);
    const { tasks, items } = hashes(out, "ru", courseOne);
    // Two choice questions may share their options and correct index, so quiz items are
    // not required to differ; lessons and practice tasks are.
    expect(new Set([...withExercise, ...tasks]).size).toBe(9 + tasks.length);
    expect(items).toEqual(readJson<QuizSource>(path.join(dir, "quiz.en.json")).map(itemHash));
    // Never in the file that holds nothing but solutions and notes, nor in course.json.
    for (const name of ["answers.json", "course.json", "reference.json"]) {
      const text = readFileSync(path.join(out, "en/courses", courseOne, name), "utf8");
      expect(text).not.toContain("contentHash");
      expect(text).not.toContain("itemHashes");
      for (const hash of [...withExercise, ...tasks, ...items]) expect(text).not.toContain(hash);
    }
  });
});
