import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildContent, stableJson } from "../scripts/content/build";
import type { CompiledCourse, CompiledScreens } from "@/content/compiled";
import { lessonProfile, screenProfile } from "@/content/html-rules";
import { sanitizeHtml } from "@/content/sanitize";
import { createContentStore } from "@/server/content";

const repo = path.resolve(import.meta.dirname, "..");
const course = "w01-fixture-course";
const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tree(change?: (courseDir: string, root: string) => void): { root: string; out: string } {
  const root = mkdtempSync(path.join(tmpdir(), "content-build-"));
  temps.push(root);
  cpSync(path.join(repo, "tests/fixtures/content"), root, { recursive: true });
  cpSync(path.join(repo, "content/schemas"), path.join(root, "schemas"), { recursive: true });
  rmSync(path.join(root, "schemas", "not-executed.json"), { force: true });
  rmSync(path.join(root, "html-cases"), { recursive: true });
  change?.(path.join(root, "courses", course), root);
  return { root, out: path.join(root, ".content") };
}
const readJson = <T>(file: string) => JSON.parse(readFileSync(file, "utf8")) as T;
const allFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .sort();

describe("sanitizeHtml", () => {
  it.each([
    [
      "<p>Plain <strong>bold</strong> <code>x &lt; y</code></p>",
      "<p>Plain <strong>bold</strong> <code>x &lt; y</code></p>",
    ],
    ["a < b & c > d", "a &lt; b &amp; c &gt; d"],
    ["&amp; &mdash; &#x41; &bogus;", "&amp; — A &amp;bogus;"],
    ['<p onclick="x()" class="y">a</p>', "<p>a</p>"],
    ["<script>alert(1)</script><p>b</p>", "alert(1)<p>b</p>"],
    ["<p>a<!-- hidden --></p>", "<p>a</p>"],
    [
      '<a href="https://a.org/?x=1&amp;y=2">t</a>',
      '<a href="https://a.org/?x=1&amp;y=2" target="_blank" rel="noopener noreferrer">t</a>',
    ],
    ['<a href="#idea" target="_blank" rel="opener">t</a>', '<a href="#idea">t</a>'],
    ['<a href="javascript:alert(1)">t</a>', "<a>t</a>"],
    ['<a href=" JAVASCRIPT:alert(1)">t</a>', "<a>t</a>"],
    ['<a = href="javascript:x" onclick="y">t</a>', "<a>t</a>"],
    [
      '<a href="https://a.org/&quot; onmouseover=&quot;x">t</a>',
      '<a href="https://a.org/&quot; onmouseover=&quot;x" target="_blank" rel="noopener noreferrer">t</a>',
    ],
    ["<p=>x</p=>", "x"],
  ])("screen text %j", (html, expected) => {
    expect(sanitizeHtml(html, screenProfile)).toBe(expected);
  });

  it("keeps the lesson-only tags and their allowed attributes in a lesson, not in a screen", () => {
    const html =
      '<div class="lesson-nav other"><a href="#x">1</a></div><h3 id="x" style="s">T</h3><pre><code>a &lt; b</code></pre>';
    expect(sanitizeHtml(html, lessonProfile)).toBe(
      '<div><a href="#x">1</a></div><h3 id="x">T</h3><pre><code>a &lt; b</code></pre>',
    );
    expect(sanitizeHtml(html, screenProfile)).toBe('<a href="#x">1</a>T<code>a &lt; b</code>');
  });

  it("strips from an href only what a browser strips; a no-break space makes it unusable", () => {
    expect(sanitizeHtml('<a href=" \n https://docs.python.org/3/ ">x</a>', lessonProfile)).toBe(
      '<a href="https://docs.python.org/3/" target="_blank" rel="noopener noreferrer">x</a>',
    );
    // A browser keeps U+00A0, which makes this a relative link: it is left out.
    expect(sanitizeHtml('<a href="\u00a0https://docs.python.org/3/">x</a>', lessonProfile)).toBe(
      "<a>x</a>",
    );
    expect(sanitizeHtml('<a href="&nbsp;https://docs.python.org/3/">x</a>', lessonProfile)).toBe(
      "<a>x</a>",
    );
  });

  it("is stable: sanitising its own output changes nothing", () => {
    const once = sanitizeHtml(
      '<p>a &amp; b <a href="https://a.org/">c</a> &lt;tag&gt;</p>',
      screenProfile,
    );
    expect(sanitizeHtml(once, screenProfile)).toBe(once);
  });
});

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
      title: "Тестовый курс",
      // The Russian project checklist is missing (null), so the English one is shown.
      project: { deliverables: ["Repository link"] },
      has: { screens: true, quiz: true, practice: true, reference: true },
    });
    expect(ru.lessons).toHaveLength(4);
    expect(read<CompiledCourse>("uz", "course")).toMatchObject({
      locale: "uz",
      sourceLocale: "en",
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
    const { root, out } = tree((dir) => {
      const screens = readJson<{ title: string; exercise: Record<string, unknown> | null }[]>(
        path.join(dir, "screens.en.json"),
      );
      screens[1]!.title = "Удвоение числа";
      screens[1]!.exercise!.test_messages = { never: "x" };
      delete screens[1]!.exercise!.test_messages;
      writeFileSync(path.join(dir, "screens.ru.json"), JSON.stringify(screens));
    });
    expect(buildContent(root, out).ok).toBe(true);
    const ru = readJson<CompiledScreens>(path.join(out, "ru", "courses", course, "screens.json"));
    expect(ru).toMatchObject({ sourceLocale: "ru" });
    expect(ru.screens[1]).toMatchObject({
      n: 2,
      title: "Удвоение числа",
      exercise: {
        tests: "assert triple(2) == 6\nassert triple(0) == 0",
        testMessages: {},
        runtime: "pyodide",
      },
    });
  });

  it("a translated file with an error is left out, with a note; English is shown instead", () => {
    const { root, out } = tree((dir) => writeFileSync(path.join(dir, "screens.ru.json"), "[]"));
    const result = buildContent(root, out);
    expect(result.ok).toBe(true);
    expect(result.output).toContain(
      `not used, has errors (English is shown instead): courses/${course}/screens.ru.json`,
    );
    expect(
      readJson<CompiledScreens>(path.join(out, "ru", "courses", course, "screens.json"))
        .sourceLocale,
    ).toBe("en");
  });

  it("an error in an English file stops the build and writes nothing", () => {
    const { root, out } = tree((dir) => writeFileSync(path.join(dir, "quiz.en.json"), "[]"));
    const result = buildContent(root, out);
    expect(result).toMatchObject({ ok: false, files: 0 });
    expect(result.output).toMatch(/^content:build stopped: \d+ error\(s\)\./);
    expect(result.output).toContain(`F2 · courses/${course}/quiz.en.json`);
    expect(() => allFiles(out)).toThrow();
  });

  it("stableJson sorts keys at every level and ends with a newline", () => {
    expect(stableJson({ b: 1, a: [{ d: 1, c: 2 }] })).toBe(
      '{\n  "a": [\n    {\n      "c": 2,\n      "d": 1\n    }\n  ],\n  "b": 1\n}\n',
    );
  });
});

describe("content store", () => {
  const store = () => {
    const { root, out } = tree();
    buildContent(root, out);
    return createContentStore(out);
  };

  it("lists courses in track order and returns one course per locale", () => {
    const content = store();
    expect(content.listCourses("en").map((c) => c.id)).toEqual([course]);
    expect(content.getCourse("ru", course)?.title).toBe("Тестовый курс");
    expect(content.getTrack("fixture")).toMatchObject({
      visibility: "internal",
      assumes: [],
      phases: [{ id: "p0", courses: [course] }],
    });
  });

  it("returns a lesson by its 1-based number, with the total and the language it is in", () => {
    const content = store();
    expect(content.getScreen("uz", course, "2")).toMatchObject({
      screen: { n: 2, title: "Doubling a number" },
      total: 4,
      sourceLocale: "en",
    });
    expect(content.getScreen("en", course, 4)?.screen.n).toBe(4);
  });

  it.each(["0", "5", "-1", "1.5", "abc", "01", "1e0", " 1", "", "99999"])(
    "lesson number %j does not exist",
    (n) => {
      expect(store().getScreen("en", course, n)).toBeNull();
    },
  );

  it.each([
    "w09-unknown",
    "../tracks",
    `${course}/../${course}`,
    "..",
    "",
    "__proto__",
    "constructor",
  ])("course id %j is not found and reads no file", (id) => {
    const content = store();
    expect(content.getCourse("en", id)).toBeNull();
    expect(content.getScreens("en", id)).toBeNull();
    expect(content.getScreen("en", id, "1")).toBeNull();
    expect(content.getTrack(id)).toBeNull();
  });

  it("an unknown locale is not found", () => {
    expect(store().getCourse("de" as "en", course)).toBeNull();
  });

  it("says what to run when nothing has been built", () => {
    const { root } = tree();
    expect(() => createContentStore(path.join(root, "nope")).listCourses("en")).toThrow(
      /Run "pnpm content:build" first/,
    );
  });
});
