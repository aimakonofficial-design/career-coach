import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildContent } from "../scripts/content/build";
import { practiceFingerprint, quizItemFingerprint, screenFingerprint } from "@/content/fingerprint";
import type {
  CourseSource,
  PracticeTaskSource,
  QuizItemSource,
  ScreenSource,
} from "@/content/types";
import { createContentStore } from "@/server/content";
import { contentFingerprints } from "@/server/fingerprints";

const repo = path.resolve(import.meta.dirname, "..");
const course = "w01-fixture-course";
const base = mkdtempSync(path.join(tmpdir(), "fingerprints-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));

/** The fixture course, built as `pnpm content:build` builds it, after `change` to its course.json. */
function built(change?: (course: CourseSource) => void) {
  const root = mkdtempSync(path.join(base, "content-"));
  cpSync(path.join(repo, "tests/fixtures/content"), root, { recursive: true });
  if (change) {
    const file = path.join(root, "courses", course, "course.json");
    const source = JSON.parse(readFileSync(file, "utf8")) as CourseSource;
    change(source);
    writeFileSync(file, JSON.stringify(source));
  }
  cpSync(path.join(repo, "content/schemas"), path.join(root, "schemas"), { recursive: true });
  rmSync(path.join(root, "schemas", "not-executed.json"), { force: true });
  rmSync(path.join(root, "html-cases"), { recursive: true });
  const out = `${root}.out`;
  buildContent(root, out);
  const source = <T>(file: string) =>
    JSON.parse(readFileSync(path.join(root, "courses", course, file), "utf8")) as T;
  return {
    out,
    store: createContentStore(out),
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

  it("gives a course's checklist keys: its English deliverables' ids, in order (plan item DK1)", () => {
    const english = store.getCourse("en", course)?.deliverables ?? [];
    expect(english.map((item) => item.id)).toEqual(["d01"]);
    expect(store.getCourse("ru", course)?.deliverables.map((item) => item.id)).toEqual(["d01"]);
    expect(fingerprints.projectItems(course)).toEqual([{ key: "d01", kind: "build" }]);
  });

  it("keeps every key when a title changes or the items are reordered", () => {
    const second = (c: CourseSource) => {
      for (const list of [c.deliverables.en, c.deliverables.ru!]) {
        list.push({ ...structuredClone(list[0]!), id: "d02", kind: "learn", title: "Second" });
      }
    };
    const before = contentFingerprints(built(second).store).projectItems(course);
    expect(before).toEqual([
      { key: "d01", kind: "build" },
      { key: "d02", kind: "learn" },
    ]);
    const retitled = built((c) => {
      second(c);
      c.deliverables.en[0]!.title = "A tiny repository, renamed";
    });
    expect(contentFingerprints(retitled.store).projectItems(course)).toEqual(before);
    const reordered = built((c) => {
      second(c);
      c.deliverables.en.reverse();
      c.deliverables.ru!.reverse();
    });
    expect(contentFingerprints(reordered.store).projectItems(course)).toEqual(
      [...before!].reverse(),
    );
  });

  it("gives no checklist for a course whose compiled ids break the rules (checked again on read)", () => {
    // The build refuses such content; this is compiled output changed after the build.
    const { out } = built();
    const file = path.join(out, "en", "courses", course, "course.json");
    const compiled = readFileSync(file, "utf8");
    const reader = (edit: (deliverables: { id: string }[]) => void) => {
      const value = JSON.parse(compiled) as { deliverables: { id: string }[] };
      edit(value.deliverables);
      writeFileSync(file, JSON.stringify(value));
      return contentFingerprints(createContentStore(out));
    };
    const repeated = reader((list) => void list.push(structuredClone(list[0]!)));
    expect(repeated.projectItems(course)).toBeUndefined();
    expect(
      reader((list) => void (list[0]!.id = "constructor")).projectItems(course),
    ).toBeUndefined();
    expect(reader(() => {}).projectItems(course)).toEqual([{ key: "d01", kind: "build" }]);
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
