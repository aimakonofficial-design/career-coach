import { describe, expect, it } from "vitest";
import {
  codeProblem,
  lessonInput,
  MAX_CODE_POINTS,
  pathNumber,
  runInput,
  saveCodeInput,
  testsInput,
} from "./lesson-input";

// Plan item A1: what the lesson actions and routes accept, checked before any repository
// call (plan sections 4.4 and 4.5; the conditions on issue #44).
// A lesson, and the page's user tag that every write carries (issue #166): 16 base64url.
const place = { courseId: "w01-python-that-runs-unattended", n: 2 };
const lesson = { ...place, user: "A1b2C3d4E5f6G7h-" };
const ok = (schema: { safeParse(v: unknown): { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

describe("codeProblem: what may be stored as code", () => {
  it("accepts text, including none, astral characters and exactly the limit", () => {
    for (const code of ["", "print(1)\n", "s = '\u{1F600} привет'", "x".repeat(MAX_CODE_POINTS)]) {
      expect(codeProblem(code)).toBeNull();
    }
  });

  it("only a string is code: a missing field would erase stored code, a number would be stored as text", () => {
    for (const value of [undefined, null, 42, true, ["x"], { code: "x" }]) {
      expect(codeProblem(value)).toBe("invalid");
    }
  });

  it("counts Unicode code points, as the database's CHECK does: not UTF-16 units, not bytes", () => {
    // 50,000 emoji are 100,000 UTF-16 units and 200,000 bytes, and are within the limit.
    const astral = "\u{1F600}".repeat(MAX_CODE_POINTS);
    expect(astral.length).toBe(2 * MAX_CODE_POINTS);
    expect(codeProblem(astral)).toBeNull();
    expect(codeProblem(`${astral}x`)).toBe("too_large");
    expect(codeProblem("x".repeat(MAX_CODE_POINTS + 1))).toBe("too_large");
    expect(codeProblem(`${"x".repeat(MAX_CODE_POINTS - 1)}\u{1F600}`)).toBeNull();
  });

  it("a string over 100,000 UTF-16 units is too large without counting its code points; the answers at the edge are the same (A2's review)", () => {
    const units = 2 * MAX_CODE_POINTS;
    const astral = "\u{1F600}".repeat(MAX_CODE_POINTS);
    expect(astral.length).toBe(units);
    const iterate = Object.getOwnPropertyDescriptor(String.prototype, Symbol.iterator)!;
    const counted = () => {
      throw new Error("the code points were counted");
    };
    Object.defineProperty(String.prototype, Symbol.iterator, { ...iterate, value: counted });
    try {
      // Over 100,000 units there are always more than 50,000 code points: answered at once.
      expect(codeProblem(`${astral}x`)).toBe("too_large");
      expect(codeProblem("x".repeat(units + 1))).toBe("too_large");
      expect(codeProblem(`${"x".repeat(units)}\uD83D`)).toBe("too_large");
      expect(codeProblem("x".repeat(1_000_000))).toBe("too_large");
      // The guard of this test works: at 100,000 units the code points are counted.
      expect(() => codeProblem(astral)).toThrow("the code points were counted");
    } finally {
      Object.defineProperty(String.prototype, Symbol.iterator, iterate);
    }
    // At exactly 100,000 units: 50,000 emoji are within the limit, 100,000 letters are not.
    expect(codeProblem(astral)).toBeNull();
    expect(codeProblem("x".repeat(units))).toBe("too_large");
    expect(codeProblem(`${"x".repeat(units - 2)}\u{1F600}`)).toBe("too_large");
    expect(codeProblem(`${"\u{1F600}".repeat(MAX_CODE_POINTS - 1)}\uD83D`)).toBe("bad_characters");
  });

  it("refuses U+0000 and an unpaired surrogate, and accepts a pair", () => {
    for (const code of ["a\u0000b", "\u0000", "a\uD83Db", "a\uDE00b", "\uDE00\uD83D"]) {
      expect(codeProblem(code), JSON.stringify(code)).toBe("bad_characters");
    }
    expect(codeProblem("a😀b")).toBeNull();
    // Too long is said first: shortening is the thing to do.
    expect(codeProblem(`${"x".repeat(MAX_CODE_POINTS + 1)}\u0000`)).toBe("too_large");
  });
});

describe("the schemas", () => {
  it("a course id is checked for its form, a lesson number for its range", () => {
    expect(ok(lessonInput, lesson)).toBe(true);
    expect(ok(lessonInput, { ...lesson, courseId: "w99-none", n: 9999 })).toBe(true);
    const bad = [
      { ...lesson, courseId: "W01-a" },
      { ...lesson, courseId: "w1-a" },
      { ...lesson, courseId: "w01-a/../x" },
      { ...lesson, courseId: "w01-" },
      { ...lesson, courseId: `w01-${"a".repeat(100)}` },
      { ...lesson, courseId: 1 },
      { ...lesson, n: 0 },
      { ...lesson, n: 10_000 },
      { ...lesson, n: 1.5 },
      { ...lesson, n: "2" },
      { ...lesson, n: Number.NaN },
      { courseId: lesson.courseId },
      null,
      "w01-a",
    ];
    for (const value of bad) expect(ok(lessonInput, value), JSON.stringify(value)).toBe(false);
  });

  it("every object is strict: a fingerprint, or any other extra field, refuses the request", () => {
    const run = { ...lesson, passed: true, total: 3, failedCheck: null };
    const save = { ...lesson, code: "x = 1", baseVersion: 0 };
    const tests = { ...place, locale: "en" };
    for (const [schema, value] of [
      [lessonInput, lesson],
      [runInput, run],
      [saveCodeInput, save],
      [testsInput, tests],
    ] as const) {
      expect(ok(schema, value)).toBe(true);
      for (const extra of ["contentHash", "content_hash", "hash", "userId", "at", "code2"]) {
        expect(ok(schema, { ...value, [extra]: "x" }), extra).toBe(false);
      }
    }
    // recordRun takes no code: the code arrives through the code route.
    expect(ok(runInput, { ...run, code: "print(1)" })).toBe(false);
  });

  it("a save: code that can be stored, and a version from 0 to the column's largest", () => {
    const save = { ...lesson, code: "x = 1", baseVersion: 0 };
    expect(ok(saveCodeInput, { ...save, baseVersion: 2_147_483_647 })).toBe(true);
    expect(ok(saveCodeInput, { ...save, code: "" })).toBe(true);
    const bad = [
      { ...save, code: undefined },
      { ...save, code: 42 },
      { ...save, code: "x".repeat(MAX_CODE_POINTS + 1) },
      { ...save, code: "a\u0000b" },
      { ...save, code: "a\uD83Db" },
      { ...save, baseVersion: -1 },
      { ...save, baseVersion: 1.5 },
      { ...save, baseVersion: 2 ** 31 },
      { ...save, baseVersion: "0" },
      { ...lesson, code: "x" },
    ];
    for (const value of bad) expect(ok(saveCodeInput, value)).toBe(false);
  });

  it("a run report: total 1 to 200, a failed check from 1 to total and only on a fail", () => {
    const run = { ...lesson, passed: false, total: 3, failedCheck: 2 };
    const good = [
      run,
      { ...run, failedCheck: 3 },
      { ...run, total: 200, failedCheck: 200 },
      { ...run, passed: true, failedCheck: null },
      // A fail that no numbered check caused: the code raised, or the run was stopped.
      { ...run, failedCheck: null },
      { ...run, total: 1, failedCheck: null },
    ];
    for (const value of good) expect(ok(runInput, value), JSON.stringify(value)).toBe(true);
    const bad = [
      { ...run, total: 0, failedCheck: null },
      { ...run, total: 201, failedCheck: null },
      { ...run, total: 2.5 },
      { ...run, failedCheck: 0 },
      { ...run, failedCheck: 4 },
      { ...run, failedCheck: 1.5 },
      { ...run, failedCheck: undefined },
      { ...run, passed: true },
      { ...run, passed: "true" },
      { ...run, passed: 1 },
    ];
    for (const value of bad) expect(ok(runInput, value), JSON.stringify(value)).toBe(false);
  });

  it("a run that did not reach the checks: total null, only with no pass and no failed check (the architect's ruling of 2026-12-02)", () => {
    const none = { ...lesson, passed: false, total: null, failedCheck: null };
    expect(ok(runInput, none)).toBe(true);
    for (const value of [
      { ...none, passed: true },
      { ...none, failedCheck: 1 },
      { ...lesson, passed: false, failedCheck: null },
      { ...none, total: 0 },
      { ...none, total: 201 },
      { ...none, total: "3" },
      { ...none, code: "print(1)" },
      { ...none, error: "SyntaxError: bad" },
    ]) {
      expect(ok(runInput, value), JSON.stringify(value)).toBe(false);
    }
  });

  it("the tests route: one of the site's locales, and a number taken from the path's digits", () => {
    for (const locale of ["en", "ru", "uz"])
      expect(ok(testsInput, { ...place, locale })).toBe(true);
    for (const locale of ["de", "EN", "", null, undefined, ["en"]]) {
      expect(ok(testsInput, { ...place, locale })).toBe(false);
    }
    expect([pathNumber("1"), pathNumber("11"), pathNumber("9999")]).toEqual([1, 11, 9999]);
    for (const text of ["0", "01", "10000", "1.5", "-1", "1e3", " 2", "2 ", "0x2", "two", ""]) {
      expect(pathNumber(text), text).toBeNaN();
      expect(ok(testsInput, { ...place, n: pathNumber(text), locale: "en" })).toBe(false);
    }
  });
});

describe("the user tag (issue #166)", () => {
  it("every lesson write needs it, 16 base64url characters and nothing else", () => {
    const run = { passed: false, total: 3, failedCheck: 1 };
    for (const user of [
      undefined,
      "",
      "A1b2C3d4E5f6G7h",
      "A1b2C3d4E5f6G7h-x",
      "A1b2C3d4E5f6G7h=",
      7,
    ]) {
      expect(ok(lessonInput, { ...lesson, user }), String(user)).toBe(false);
      expect(ok(saveCodeInput, { ...lesson, user, code: "x", baseVersion: 0 })).toBe(false);
      expect(ok(runInput, { ...lesson, user, ...run })).toBe(false);
    }
    expect(ok(lessonInput, lesson)).toBe(true);
    expect(ok(saveCodeInput, { ...lesson, code: "x", baseVersion: 0 })).toBe(true);
    expect(ok(runInput, { ...lesson, ...run })).toBe(true);
  });
});
