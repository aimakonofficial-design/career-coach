import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildContent } from "../scripts/content/build";
import { discover, loadSchemas } from "../scripts/content/discover";
import { run, validateContent } from "../scripts/content/validate";
import type { ParseTests } from "@/content/assert-placement";
import { assertPlacementRules } from "@/content/assert-placement";
import type { CompiledLanding } from "@/content/compiled";
import type { Finding } from "@/content/findings";
import type { LandingSource } from "@/content/types";
import { createContentStore } from "@/server/content";

// Plan item LD1: the landing exercise (content/landing/exercise.<locale>.json, plan section
// 7.8) is its own content, held to the rules of a lesson's exercise, and built into
// `<locale>/landing.json` without its solution.
const repo = path.resolve(import.meta.dirname, "..");
const schemas = path.join(repo, "content/schemas");
const fixtureLanding = path.join(repo, "tests/fixtures/content/landing");
const english = JSON.parse(
  readFileSync(path.join(fixtureLanding, "exercise.en.json"), "utf8"),
) as LandingSource;
const solutionLine = "return [n for n in numbers if n % 2 == 0]";
const noPython: ParseTests = async (texts) => texts.map(() => ({ asserts: 1, nested: [] }));

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

/** A private copy of the unit fixture tree (which has the landing exercise) to break. */
function tree(change?: (landingDir: string, root: string) => void) {
  const base = mkdtempSync(path.join(tmpdir(), "content-landing-"));
  temps.push(base);
  const root = path.join(base, "content");
  cpSync(path.join(repo, "tests/fixtures/content"), root, { recursive: true });
  rmSync(path.join(root, "html-cases"), { recursive: true });
  rmSync(path.join(root, "e2e"), { recursive: true });
  change?.(path.join(root, "landing"), root);
  return { root, out: path.join(base, ".content") };
}
const editLanding = (dir: string, locale: string, change: (data: LandingSource) => void) => {
  const file = path.join(dir, `exercise.${locale}.json`);
  const data = JSON.parse(readFileSync(file, "utf8")) as LandingSource;
  change(data);
  writeFileSync(file, JSON.stringify(data));
};
const brief = (findings: Finding[]) =>
  findings
    .filter((f) => f.file?.startsWith("landing") || f.rule === "L1")
    .map((f) => `${f.level} ${f.rule} ${f.file}${f.at ? ` ${f.at}` : ""}: ${f.message}`)
    .sort();
const check = async (root: string) =>
  brief((await validateContent({ root, schemas, exec: false, parse: noPython })).findings);
const allFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));

describe("the landing exercise in the validator", () => {
  it("the fixture passes: English and Russian load, and only the Uzbek file is reported missing", async () => {
    const { root } = tree();
    const { tree: loaded } = discover(root, loadSchemas(root, schemas));
    expect(loaded.landing?.en?.title).toBe("Keep the even numbers");
    expect(loaded.landing?.ru?.title).toBe("Оставьте чётные числа");
    expect(await check(root)).toEqual(["info F6 landing/exercise.uz.json: not translated yet"]);
  });

  it("L1: no landing folder is a warning, never an error, and the rest is checked as before", async () => {
    const { root } = tree((dir) => rmSync(dir, { recursive: true }));
    expect(await check(root)).toEqual([
      "warning L1 landing/exercise.en.json: landing exercise pending: the landing page has no exercise until this file is written",
    ]);
    const report = await run(["--root", root, "--schemas", schemas, "--no-exec"], noPython);
    expect(report.exitCode, report.output).toBe(0);
    expect(report.output).toContain(
      "WARNING · L1 · landing/exercise.en.json · landing exercise pending",
    );
  });

  it("--course checks one course and leaves the landing exercise out", async () => {
    const { root } = tree((dir) => rmSync(dir, { recursive: true }));
    const report = await validateContent({
      root,
      schemas,
      exec: false,
      parse: noPython,
      course: "w01-fixture-course",
    });
    expect(brief(report.findings)).toEqual([]);
  });

  it("F5: a translation without English, an unknown file, a folder that is a file, a symbolic link", async () => {
    const noEnglish = tree((dir) => rmSync(path.join(dir, "exercise.en.json")));
    expect(await check(noEnglish.root)).toEqual([
      "error F5 landing/exercise.ru.json: translation exists but exercise.en.json does not",
      "warning L1 landing/exercise.en.json: landing exercise pending: the landing page has no exercise until this file is written",
    ]);
    const extra = tree((dir) => writeFileSync(path.join(dir, "notes.md"), "x"));
    expect(await check(extra.root)).toContain(
      "error F5 landing/notes.md: unknown file; the landing exercise is exercise.<locale>.json",
    );
    const file = tree((dir) => {
      rmSync(dir, { recursive: true });
      writeFileSync(dir, "{}");
    });
    expect(await check(file.root)).toEqual([
      "error F5 landing: unknown file; the landing exercise is landing/exercise.<locale>.json",
      "warning L1 landing/exercise.en.json: landing exercise pending: the landing page has no exercise until this file is written",
    ]);
    const link = tree((dir) => {
      rmSync(path.join(dir, "exercise.ru.json"));
      symlinkSync(path.join(dir, "exercise.en.json"), path.join(dir, "exercise.ru.json"));
    });
    expect(await check(link.root)).toContain(
      "error F5 landing/exercise.ru.json: symbolic links are not allowed in content",
    );
    const nested = tree((dir) => mkdirSync(path.join(dir, "exercise.uz.json")));
    expect(await check(nested.root)).toContain(
      "error F5 landing/exercise.uz.json: expected a file",
    );
  });

  it("F2: the schema refuses a missing solution or tests, a runtime, tutor notes and blanks", async () => {
    const { root } = tree((dir) =>
      editLanding(dir, "en", (data) => {
        delete (data as Partial<LandingSource>).solution;
        delete (data as Partial<LandingSource>).tests;
        Object.assign(data, { runtime: "torch", checks: "notes", title: " " });
      }),
    );
    expect(await check(root)).toEqual([
      'error F2 landing/exercise.en.json /: missing "solution"',
      'error F2 landing/exercise.en.json /: missing "tests"',
      'error F2 landing/exercise.en.json /: unknown key "checks"',
      'error F2 landing/exercise.en.json /: unknown key "runtime"',
      "error F2 landing/exercise.en.json /title: must not be blank",
      "info F6 landing/exercise.uz.json: not translated yet",
    ]);
  });

  it("H1, H3 and U1-U3 apply to the instructions, in every locale", async () => {
    const { root } = tree((dir) =>
      editLanding(dir, "ru", (data) => {
        data.instructions = [
          "<script>x</script>",
          "a < b",
          '<a href="https://unknown.example.org/x">x</a>',
        ];
      }),
    );
    const found = await check(root);
    expect(
      found.some((line) => line.startsWith("error H1 landing/exercise.ru.json /instructions/0")),
    ).toBe(true);
    expect(found).toContain(
      'error H3 landing/exercise.ru.json /instructions/1: has a "<" that is not part of a tag; write it as &lt;',
    );
    expect(
      found.some((line) => line.startsWith("error U3 landing/exercise.ru.json /instructions/2")),
    ).toBe(true);
    expect(found).toContain(
      "warning S2 landing/exercise.ru.json /instructions: has 3 items, English has 2; a step may have been lost",
    );
  });

  it("S2: a translation keeps English's starter, solution and tests; comments may differ", async () => {
    const { root } = tree((dir) =>
      editLanding(dir, "ru", (data) => {
        data.starter = "def evens(nums):\n    ...";
        data.solution = "def evens(numbers):\n    return numbers";
        data.tests = "assert evens([]) == []";
      }),
    );
    const message = "must be the same code as in English (only comments may differ)";
    expect(await check(root)).toEqual([
      `error S2 landing/exercise.ru.json /solution: ${message}`,
      `error S2 landing/exercise.ru.json /starter: ${message}`,
      `error S2 landing/exercise.ru.json /tests: ${message}`,
      // The messages are keyed by English's tests, which still have that message.
      "info F6 landing/exercise.uz.json: not translated yet",
    ]);
  });

  it("S5: test_messages only in translations, keyed by an assertion message of the tests", async () => {
    const { root } = tree((dir) => {
      editLanding(dir, "en", (data) => void (data.test_messages = { x: "y" }));
      editLanding(dir, "ru", (data) => void (data.test_messages = { "no such message": "нет" }));
    });
    expect(await check(root)).toEqual([
      "error S5 landing/exercise.en.json /test_messages: belongs in translated files only; English messages are in tests",
      'error S5 landing/exercise.ru.json /test_messages: "no such message" is not an assertion message in tests; the key must be the exact English text',
      "info F6 landing/exercise.uz.json: not translated yet",
    ]);
  });

  it("L2: tests or a solution copied from a course's lesson are an error, comments aside; not with --course", async () => {
    const copied = tree((dir) => {
      for (const locale of ["en", "ru"]) {
        editLanding(dir, locale, (data) => {
          data.tests = "# copied\nassert triple(2) == 6\nassert triple(0) == 0";
          data.solution = "def triple(n):\n    return n * 3  # the same";
          delete data.test_messages;
        });
      }
    });
    const lesson = "courses/w01-fixture-course/screens.en.json lesson 2";
    const why =
      "write the landing exercise for the landing page, since its tests are public and a lesson's are not";
    const found = (await check(copied.root)).filter((line) => line.includes(" L2 "));
    expect(found).toEqual([
      `error L2 landing/exercise.en.json /solution: is the solution of ${lesson}; ${why}`,
      `error L2 landing/exercise.en.json /tests: is the tests of ${lesson}; ${why}`,
    ]);
    // A structure rule: --no-exec runs it and the command fails.
    const report = await run(["--root", copied.root, "--schemas", schemas, "--no-exec"], noPython);
    expect(report.exitCode).toBe(1);
    expect(report.output).toContain("ERROR   · L2 · landing/exercise.en.json · /tests");
    // --course leaves the landing exercise out, and so this rule.
    const one = await validateContent({
      root: copied.root,
      schemas,
      exec: false,
      parse: noPython,
      course: "w01-fixture-course",
    });
    expect(one.findings.filter((f) => f.rule === "L2")).toEqual([]);
    // Only one of the two copied is still an error; the fixture's own exercise is not.
    const tests = tree((dir) =>
      editLanding(dir, "en", (data) => void (data.tests = "assert result == 'ok'")),
    );
    expect((await check(tests.root)).filter((line) => line.includes(" L2 "))).toEqual([
      `error L2 landing/exercise.en.json /tests: is the tests of courses/w01-fixture-course/screens.en.json lesson 3; ${why}`,
    ]);
  });

  it("X10: the landing exercise's tests are parsed in every locale; a nested assert is an error", async () => {
    const { root } = tree();
    const { tree: loaded } = discover(root, loadSchemas(root, schemas));
    const seen: string[] = [];
    const nested: ParseTests = async (texts) => {
      seen.push(...texts);
      return texts.map((text) =>
        text === english.tests
          ? { asserts: 1, nested: [{ line: 2, within: [["if", null, 1]] }] }
          : { asserts: 1, nested: [] },
      );
    };
    const { findings, checked } = await assertPlacementRules(loaded, nested);
    expect(seen).toContain(english.tests);
    expect(checked).toBe(4); // two lessons and the landing exercise in English and Russian
    const landing = findings.filter((f) => f.file?.startsWith("landing/"));
    expect(landing.map((f) => [f.rule, f.course, f.file, f.at])).toEqual([
      ["X10", null, "landing/exercise.en.json", "/tests"],
      ["X10", null, "landing/exercise.ru.json", "/tests"],
    ]);
    expect(landing[0]!.message).toMatch(
      /^the landing exercise, tests line 2: an assert inside "if" at line 1\./,
    );
  });
});

describe("the landing exercise in the build", () => {
  it("writes <locale>/landing.json for every locale, Uzbek in English, and never the solution", () => {
    const { root, out } = tree();
    const built = buildContent(root, out, undefined, schemas);
    expect(built.ok, built.output).toBe(true);
    const read = (locale: string) =>
      JSON.parse(readFileSync(path.join(out, locale, "landing.json"), "utf8")) as CompiledLanding;
    expect(read("en")).toEqual({
      locale: "en",
      sourceLocale: "en",
      title: "Keep the even numbers",
      instructionsHtml: english.instructions,
      starter: english.starter,
      tests: english.tests,
      testMessages: {},
    });
    expect(read("ru")).toMatchObject({
      locale: "ru",
      sourceLocale: "ru",
      title: "Оставьте чётные числа",
      tests: english.tests,
      testMessages: {
        "evens([1, 2, 3, 4]) should be [2, 4]": "evens([1, 2, 3, 4]) должна вернуть [2, 4]",
      },
    });
    expect(read("uz")).toEqual({ ...read("en"), locale: "uz" });
    // Nothing compiled holds the solution: not landing.json, not answers.json, nothing.
    const files = allFiles(out);
    expect(files.filter((file) => file.endsWith("landing.json"))).toHaveLength(3);
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toContain(solutionLine);
      expect(text, file).not.toContain(JSON.stringify(english.solution).slice(1, -1));
      if (file.endsWith("landing.json")) expect(text, file).not.toMatch(/solution/i);
    }
  });

  it("without content/landing/ the build succeeds and writes no landing.json", () => {
    const { root, out } = tree((dir) => rmSync(dir, { recursive: true }));
    const built = buildContent(root, out, undefined, schemas);
    expect(built.ok, built.output).toBe(true);
    expect(allFiles(out).filter((file) => file.endsWith("landing.json"))).toEqual([]);
    expect(createContentStore(out).getLanding("en")).toBeNull();
  });

  it("tests are always English's: a Russian file whose tests differ by a comment still compiles to English's", () => {
    const { root, out } = tree((dir) =>
      editLanding(dir, "ru", (data) => void (data.tests = `# проверки\n${data.tests}`)),
    );
    const built = buildContent(root, out, undefined, schemas);
    expect(built.ok, built.output).toBe(true);
    expect(built.output).not.toContain("not used");
    const ru = JSON.parse(
      readFileSync(path.join(out, "ru", "landing.json"), "utf8"),
    ) as CompiledLanding;
    expect(ru).toMatchObject({ sourceLocale: "ru", tests: english.tests });
  });

  it("an unknown entry under landing/ stops the build, also when it is named like a translation", () => {
    for (const make of [
      (dir: string) => writeFileSync(path.join(dir, "evil.ru.json"), "{}"),
      (dir: string) =>
        symlinkSync(path.join(dir, "exercise.en.json"), path.join(dir, "evil.uz.json")),
    ]) {
      const { root, out } = tree(make);
      const result = buildContent(root, out, undefined, schemas);
      expect(result.ok, result.output).toBe(false);
      expect(result.output).toMatch(
        /content:build stopped: 1 error\(s\)[\s\S]*F5 · landing\/evil\.(ru|uz)\.json/,
      );
    }
  });

  it("a Russian file with an error is left out with a note, and English is shown; an English error stops the build", () => {
    const broken = tree((dir) =>
      editLanding(dir, "ru", (data) => void (data.solution = "def evens(numbers):\n    return []")),
    );
    const built = buildContent(broken.root, broken.out, undefined, schemas);
    expect(built.ok, built.output).toBe(true);
    expect(built.output).toContain("not used, has errors (S2): landing/exercise.ru.json");
    const ru = JSON.parse(
      readFileSync(path.join(broken.out, "ru", "landing.json"), "utf8"),
    ) as CompiledLanding;
    expect(ru).toMatchObject({ locale: "ru", sourceLocale: "en", title: english.title });

    const stopped = tree((dir) =>
      editLanding(dir, "en", (data) => void (data.instructions = ["<script>x</script>"])),
    );
    const result = buildContent(stopped.root, stopped.out, undefined, schemas);
    expect(result.ok).toBe(false);
    expect(result.output).toMatch(/H1 · landing\/exercise\.en\.json/);
  });

  it("the fixture server's tree has a landing exercise in English and Russian, and its build holds no solution (plan 11.5)", () => {
    const e2e = path.join(repo, "tests/fixtures/content/e2e");
    const solution = (
      JSON.parse(readFileSync(path.join(e2e, "landing/exercise.en.json"), "utf8")) as LandingSource
    ).solution;
    const base = mkdtempSync(path.join(tmpdir(), "fixture-landing-"));
    temps.push(base);
    const out = path.join(base, ".content-fixture");
    const built = buildContent(e2e, out, base, schemas);
    expect(built.ok, built.output).toBe(true);
    const store = createContentStore(out);
    expect(store.getLanding("en")?.sourceLocale).toBe("en");
    expect(store.getLanding("ru")?.sourceLocale).toBe("ru");
    expect(store.getLanding("uz")?.sourceLocale).toBe("en");
    const solutionBody = solution.split("\n").at(-1)!.trim();
    for (const file of allFiles(out)) {
      expect(readFileSync(file, "utf8"), file).not.toContain(solutionBody);
    }
  });
});

describe("the store's landing reader", () => {
  const { root, out } = tree();
  buildContent(root, out, undefined, schemas);
  const store = createContentStore(out);

  it("reads <locale>/landing.json for a locale of the manifest, and nothing for anything else", () => {
    expect(store.getLanding("en")?.title).toBe("Keep the even numbers");
    for (const hostile of [
      "",
      "EN",
      "../en",
      "en/../en",
      "courses",
      "en/courses/w01-fixture-course",
      "__proto__",
      "constructor",
      "toString",
      "en\u0000",
    ]) {
      expect(store.getLanding(hostile as "en"), JSON.stringify(hostile)).toBeNull();
    }
  });
});
