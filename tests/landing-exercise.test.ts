import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildContent } from "../scripts/content/build";
import type { ContentStore } from "@/server/content";

// Plan item LD1, plan sections 6 and 12 (row 16): `landingExercise(locale)` is the access
// layer's public read. It checks no enrolment, so it must be unable to return anything but
// the landing exercise, and it returns nothing while the `landing-exercise` flag is off.
const state = vi.hoisted(() => ({
  store: null as ContentStore | null,
  flags: [] as string[],
  reads: [] as string[],
}));
vi.mock("@/server/db", () => ({ db: {} }));
vi.mock("@/server/flags", () => ({ isEnabled: (flag: string) => state.flags.includes(flag) }));
vi.mock("@/server/content", () => ({
  // Every property of the store the access layer touches is recorded.
  content: () =>
    new Proxy(state.store!, {
      get(target, key, receiver) {
        state.reads.push(String(key));
        return Reflect.get(target, key, receiver) as unknown;
      },
    }),
}));

import * as access from "@/server/course-access";
import { landingExercise } from "@/server/course-access";

const repo = path.resolve(import.meta.dirname, "..");
let createContentStore: (dir: string) => ContentStore;
const base = mkdtempSync(path.join(tmpdir(), "landing-access-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));

beforeAll(async () => {
  const root = path.join(base, "content");
  cpSync(path.join(repo, "tests/fixtures/content"), root, { recursive: true });
  rmSync(path.join(root, "e2e"), { recursive: true });
  const out = path.join(base, ".content");
  const built = buildContent(root, out, base, path.join(repo, "content/schemas"));
  expect(built.ok, built.output).toBe(true);
  // The real store, which really holds a course: the reader must never reach it.
  ({ createContentStore } =
    await vi.importActual<typeof import("@/server/content")>("@/server/content"));
  state.store = createContentStore(out);
  expect(state.store.getCourse("en", "w01-fixture-course")).not.toBeNull();
});
beforeEach(() => {
  state.flags = ["landing-exercise"];
  state.reads = [];
});

describe("landingExercise", () => {
  it("returns the landing exercise for each locale, Uzbek in English, with exactly these fields", () => {
    const en = landingExercise("en");
    expect(en).toEqual({
      locale: "en",
      sourceLocale: "en",
      title: "Keep the even numbers",
      instructionsHtml: [
        "Write <code>evens(numbers)</code> that returns the even numbers, in order.",
        "Press Run.",
      ],
      starter: "def evens(numbers):\n    ...",
      tests:
        "assert evens([1, 2, 3, 4]) == [2, 4], 'evens([1, 2, 3, 4]) should be [2, 4]'\nassert evens([]) == []",
      testMessages: {},
    });
    expect(landingExercise("ru")).toMatchObject({ locale: "ru", sourceLocale: "ru" });
    expect(landingExercise("uz")).toMatchObject({ locale: "uz", sourceLocale: "en" });
    expect(JSON.stringify([en, landingExercise("ru")])).not.toMatch(/solution|n % 2 == 0/);
  });

  it("returns nothing while the landing-exercise flag is off, and reads nothing", () => {
    state.flags = ["course-locks"];
    for (const locale of ["en", "ru", "uz"] as const) expect(landingExercise(locale)).toBeNull();
    expect(state.reads).toEqual([]);
  });

  it("cannot return a course: it reads only the store's landing reader", () => {
    for (const locale of ["en", "ru", "uz"] as const) landingExercise(locale);
    expect(new Set(state.reads)).toEqual(new Set(["getLanding"]));
  });

  it("answers anything but a locale of the app with null, without reading the content", () => {
    const hostile: unknown[] = [
      "",
      "EN",
      "en ",
      "../en",
      "en/../ru",
      "en/courses/w01-fixture-course",
      "courses",
      "tracks/fixture",
      "manifest",
      "__proto__",
      "constructor",
      "toString",
      "en\u0000",
      null,
      undefined,
      0,
      ["en"],
      { toString: () => "en" },
    ];
    for (const locale of hostile) {
      expect(landingExercise(locale as "en"), String(JSON.stringify(locale))).toBeNull();
    }
    expect(state.reads).toEqual([]);
  });

  it("returns a copy: changing what one caller got changes nothing for the next", () => {
    const first = landingExercise("ru")!;
    first.instructionsHtml.push("<p>changed</p>" as never);
    first.testMessages.extra = "changed";
    first.title = "changed";
    const second = landingExercise("ru")!;
    expect(second.title).toBe("Оставьте чётные числа");
    expect(second.instructionsHtml).toHaveLength(2);
    expect(second.testMessages).not.toHaveProperty("extra");
  });

  it("is built field by field: a key the compiled file should not have does not pass through", () => {
    const dir = mkdtempSync(path.join(base, "extra-"));
    const root = path.join(dir, "content");
    cpSync(path.join(repo, "tests/fixtures/content"), root, { recursive: true });
    rmSync(path.join(root, "e2e"), { recursive: true });
    const out = path.join(dir, ".content");
    expect(buildContent(root, out, dir, path.join(repo, "content/schemas")).ok).toBe(true);
    const file = path.join(out, "ru", "landing.json");
    const compiled = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    writeFileSync(file, JSON.stringify({ ...compiled, solution: "SECRET", contentHash: "x" }));
    const saved = state.store;
    state.store = createContentStore(out);
    try {
      expect(state.store.getLanding("ru")).toHaveProperty("solution", "SECRET");
      const found = landingExercise("ru")!;
      expect(Object.keys(found).sort()).toEqual([
        "instructionsHtml",
        "locale",
        "sourceLocale",
        "starter",
        "testMessages",
        "tests",
        "title",
      ]);
      expect(JSON.stringify(found)).not.toContain("SECRET");
    } finally {
      state.store = saved;
    }
  });

  it("returns null when the content has no landing exercise", () => {
    const empty = mkdtempSync(path.join(base, "none-"));
    const root = path.join(empty, "content");
    cpSync(path.join(repo, "tests/fixtures/content"), root, { recursive: true });
    rmSync(path.join(root, "e2e"), { recursive: true });
    rmSync(path.join(root, "landing"), { recursive: true });
    const out = path.join(empty, ".content");
    expect(buildContent(root, out, empty, path.join(repo, "content/schemas")).ok).toBe(true);
    const saved = state.store;
    state.store = createContentStore(out);
    try {
      expect(landingExercise("en")).toBeNull();
    } finally {
      state.store = saved;
    }
  });

  it("is the only export of the access layer that takes no user (plan section 6)", () => {
    // courseAccess takes the signed-in user's id; buildCourseAccess, its testable form,
    // takes that user's role and enrolments. landingExercise takes a locale and nothing else.
    expect(Object.keys(access).sort()).toEqual([
      "buildCourseAccess",
      "courseAccess",
      "landingExercise",
    ]);
    expect(access.landingExercise).toHaveLength(1);
  });
});
