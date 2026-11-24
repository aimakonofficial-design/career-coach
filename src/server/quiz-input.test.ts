import { describe, expect, it } from "vitest";
import { MAX_ANSWER_LENGTH, quizInput } from "./quiz-input";

// Plan item QZ1: what submitQuiz accepts, checked by the guard before the limit, the
// access check and any grading (plan section 6; condition 3 on issue #44).
const course = "w01-python-that-runs-unattended";
const ten = [0, 1, 2, 3, null, 1, "a\nb", "", null, "привет \u{1F600}"];
const ok = (value: unknown) => quizInput.safeParse(value).success;

describe("quizInput", () => {
  it("accepts a course, a locale and up to ten answers: an index 0 to 3, text, or none", () => {
    for (const locale of ["en", "ru", "uz"]) {
      expect(ok({ courseId: course, locale, answers: ten }), locale).toBe(true);
    }
    expect(ok({ courseId: course, locale: "en", answers: [null] })).toBe(true);
    expect(MAX_ANSWER_LENGTH).toBe(2000);
    expect(ok({ courseId: course, locale: "en", answers: ["x".repeat(2000)] })).toBe(true);
  });

  it("is strict: a score, a pass, a time, a fingerprint or any other field refuses the request", () => {
    for (const extra of [
      { score: 10 },
      { passed: true },
      { at: "2026-11-23T00:00:00Z" },
      { takenAt: "2026-11-23T00:00:00Z" },
      { itemHashes: ["x"] },
      { userId: "someone" },
    ]) {
      expect(
        ok({ courseId: course, locale: "en", answers: ten, ...extra }),
        JSON.stringify(extra),
      ).toBe(false);
    }
  });

  it("refuses each malformed field", () => {
    const base = { courseId: course, locale: "en", answers: ten };
    const bad: unknown[] = [
      null,
      "x",
      [],
      { ...base, courseId: "../w01" },
      { ...base, courseId: "W01-a" },
      { ...base, courseId: `w01-${"a".repeat(100)}` },
      { ...base, locale: "de" },
      { ...base, locale: undefined },
      { ...base, answers: undefined },
      { ...base, answers: [] },
      { ...base, answers: [...ten, null] },
      { ...base, answers: "0,1,2" },
      { ...base, answers: [4] },
      { ...base, answers: [-1] },
      { ...base, answers: [1.5] },
      { ...base, answers: [true] },
      { ...base, answers: [{ index: 1 }] },
      { ...base, answers: [[1]] },
      { ...base, answers: [undefined] },
      { ...base, answers: ["x".repeat(2001)] },
      { ...base, answers: ["a\u0000b"] },
      { ...base, answers: ["lone \ud800 surrogate"] },
      { ...base, answers: ["lone \udc00 surrogate"] },
    ];
    for (const value of bad) expect(ok(value), JSON.stringify(value)?.slice(0, 80)).toBe(false);
    // A sparse array has a hole, which is not an answer.
    const sparse: unknown[] = [0];
    sparse[2] = 1;
    expect(ok({ ...base, answers: sparse })).toBe(false);
  });

  it("gives back exactly the three fields it checked", () => {
    const parsed = quizInput.parse({ courseId: course, locale: "ru", answers: ten });
    expect(Object.keys(parsed).sort()).toEqual(["answers", "courseId", "locale"]);
    expect(parsed.answers).toEqual(ten);
  });
});
