import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compileCourse } from "@/content/compile";
import type { CourseEntry } from "@/content/tree";
import type { ScreensSource } from "@/content/types";

// Security's condition F1 on plan item A1 (issue #44, the audit of #48): the compiled
// `runtime` comes from the English screen, as `tests` and the fingerprint do. A torch
// exercise's tests are never served to a browser (the tests route refuses them), and a
// translation must not be able to change which exercises those are.
const dir = path.resolve(import.meta.dirname, "fixtures/content/courses/w01-fixture-course");
const read = <T>(name: string) => JSON.parse(readFileSync(path.join(dir, name), "utf8")) as T;

function compiled(change: (en: ScreensSource, ru: ScreensSource) => void) {
  const en = read<ScreensSource>("screens.en.json");
  const ru = structuredClone(en);
  change(en, ru);
  const entry: CourseEntry = {
    id: "w01-fixture-course",
    course: read("course.json"),
    screens: { en, ru },
    practice: {},
    quiz: {},
    lessonHtml: {},
  };
  const exercises = (locale: "en" | "ru") =>
    compileCourse(entry, locale)!.screens!.screens.map((screen) => screen.exercise);
  return { en: exercises("en"), ru: exercises("ru") };
}

describe("an exercise's runtime is English's, in every locale", () => {
  const index = read<ScreensSource>("screens.en.json").findIndex((screen) => screen.exercise);

  it("the fixture has an exercise to test with, and it runs in the browser", () => {
    expect(index).toBeGreaterThanOrEqual(0);
    const plain = compiled(() => {});
    expect(plain.en[index]?.runtime).toBe("pyodide");
    expect(plain.ru[index]?.runtime).toBe("pyodide");
  });

  it("a torch exercise whose translation leaves the runtime out, or says pyodide, is compiled as torch", () => {
    for (const translated of [undefined, "pyodide"] as const) {
      const built = compiled((en, ru) => {
        en[index]!.exercise!.runtime = "torch";
        if (translated) ru[index]!.exercise!.runtime = translated;
        else delete ru[index]!.exercise!.runtime;
      });
      expect(built.en[index]?.runtime).toBe("torch");
      expect(built.ru[index]?.runtime, String(translated)).toBe("torch");
    }
  });

  it("a translation cannot make a browser exercise a torch one either", () => {
    const built = compiled((_en, ru) => {
      ru[index]!.exercise!.runtime = "torch";
    });
    expect(built.ru[index]?.runtime).toBe("pyodide");
  });
});
