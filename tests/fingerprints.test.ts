import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildContent } from "../scripts/content/build";
import { practiceFingerprint, quizItemFingerprint, screenFingerprint } from "@/content/fingerprint";
import type { PracticeTaskSource, QuizItemSource, ScreenSource } from "@/content/types";
import { deliverableKey } from "@/content/deliverable-key";
import { createContentStore } from "@/server/content";
import { contentFingerprints } from "@/server/fingerprints";

const repo = path.resolve(import.meta.dirname, "..");
const course = "w01-fixture-course";
const base = mkdtempSync(path.join(tmpdir(), "fingerprints-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));

/** The fixture course, built as `pnpm content:build` builds it. */
function built() {
  const root = path.join(base, "content");
  cpSync(path.join(repo, "tests/fixtures/content"), root, { recursive: true });
  cpSync(path.join(repo, "content/schemas"), path.join(root, "schemas"), { recursive: true });
  rmSync(path.join(root, "schemas", "not-executed.json"), { force: true });
  rmSync(path.join(root, "html-cases"), { recursive: true });
  buildContent(root, path.join(base, ".content"));
  const source = <T>(file: string) =>
    JSON.parse(readFileSync(path.join(root, "courses", course, file), "utf8")) as T;
  return {
    store: createContentStore(path.join(base, ".content")),
    screens: source<ScreenSource[]>("screens.en.json"),
    tasks: source<PracticeTaskSource[]>("practice.en.json"),
    quiz: source<QuizItemSource[]>("quiz.en.json"),
  };
}

describe("contentFingerprints", () => {
  const { store, screens, tasks, quiz } = built();
  const fingerprints = contentFingerprints(store);

  it("gives each lesson the fingerprint of its English exercise, and null without one", () => {
    const expected = screens.map(screenFingerprint);
    expect(expected.map((hash) => hash === null)).toEqual([true, false, false, true]);
    expect(screens.map((_, i) => fingerprints.lesson(course, i + 1))).toEqual(expected);
  });

  it("gives each practice task the fingerprint of its English title and starter", () => {
    expect(tasks).toHaveLength(3);
    expect(tasks.map((_, i) => fingerprints.practiceTask(course, i + 1))).toEqual(
      tasks.map(practiceFingerprint),
    );
    expect(store.getPractice("ru", course)?.tasks).toHaveLength(3);
    expect(store.getPractice("en", "w99-none")).toBeNull();
  });

  it("gives each quiz question the fingerprint of its English item, in order (plan item D2)", () => {
    expect(quiz).toHaveLength(10);
    expect(fingerprints.quizItems(course)).toEqual(quiz.map(quizItemFingerprint));
    expect(store.getQuiz("en", course)?.items).toHaveLength(10);
    expect(store.getQuiz("ru", "w99-none")).toBeNull();
  });

  it("gives a course's checklist keys from its English deliverables, in order (plan item D2)", () => {
    const english = store.getCourse("en", course)?.deliverables ?? [];
    expect(english.length).toBeGreaterThan(0);
    expect(fingerprints.projectItems(course)).toEqual(
      english.map((item) => ({ key: deliverableKey(item), kind: item.kind })),
    );
  });

  it("answers undefined for what the content does not have", () => {
    for (const n of [0, 5, -1, 1.5, Number.NaN]) {
      expect(fingerprints.lesson(course, n), String(n)).toBeUndefined();
    }
    for (const k of [0, 4, -1, 1.5, Number.NaN]) {
      expect(fingerprints.practiceTask(course, k), String(k)).toBeUndefined();
    }
    for (const id of ["w99-none", "../w01-fixture-course", ""]) {
      expect(fingerprints.lesson(id, 1)).toBeUndefined();
      expect(fingerprints.practiceTask(id, 1)).toBeUndefined();
      expect(fingerprints.quizItems(id)).toBeUndefined();
      expect(fingerprints.projectItems(id)).toBeUndefined();
    }
  });
});
