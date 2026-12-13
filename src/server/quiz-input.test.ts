import { describe, expect, it } from "vitest";
import { MAX_ANSWER_LENGTH, quizInput, quizUserInput } from "./quiz-input";
import { userTag } from "./user-tag";

// Plan item QZ1: what submitQuiz accepts, checked by the guard before the limit, the
// access check and any grading (plan section 6; condition 3 on issue #44).
const course = "w01-python-that-runs-unattended";
const ten = [0, 1, 2, 3, null, 1, "a\nb", "", null, "привет \u{1F600}"];
/** The page's user tag (plan section 7.3, security's ruling of 2026-12-13; issue #166). */
const user = userTag("someone");
const ok = (value: unknown) => quizInput.safeParse(value).success;

describe("quizInput", () => {
  it("accepts a course, a locale, up to ten answers (an index 0 to 3, text, or none) and the page's user tag", () => {
    for (const locale of ["en", "ru", "uz"]) {
      expect(ok({ courseId: course, locale, answers: ten, user }), locale).toBe(true);
    }
    expect(ok({ courseId: course, locale: "en", answers: [null], user })).toBe(true);
    expect(MAX_ANSWER_LENGTH).toBe(2000);
    expect(ok({ courseId: course, locale: "en", answers: ["x".repeat(2000)], user })).toBe(true);
    // Any 16 characters of the tag's alphabet: whose tag it is, is the guard's question.
    expect(ok({ courseId: course, locale: "en", answers: ten, user: "A-_0".repeat(4) })).toBe(true);
  });

  it("refuses a submit without the page's user tag, or with one of another form", () => {
    const base = { courseId: course, locale: "en", answers: ten };
    expect(user).toMatch(/^[\w-]{16}$/);
    for (const tag of [undefined, null, "", user.slice(1), `${user}x`, `${user.slice(1)}=`]) {
      expect(ok({ ...base, user: tag }), String(tag)).toBe(false);
    }
    for (const tag of [`${user.slice(1)}.`, `${user.slice(1)} `, 16, ["x".repeat(16)]]) {
      expect(ok({ ...base, user: tag }), String(tag)).toBe(false);
    }
    expect(ok(base)).toBe(false);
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
        ok({ courseId: course, locale: "en", answers: ten, user, ...extra }),
        JSON.stringify(extra),
      ).toBe(false);
    }
  });

  it("refuses each malformed field", () => {
    const base = { courseId: course, locale: "en", answers: ten, user };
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

  it("gives back exactly the four fields it checked", () => {
    const parsed = quizInput.parse({ courseId: course, locale: "ru", answers: ten, user });
    expect(Object.keys(parsed).sort()).toEqual(["answers", "courseId", "locale", "user"]);
    expect(parsed.answers).toEqual(ten);
  });
});

describe("quizUserInput (the quiz page's confirmation, plan section 7.3, rule 2)", () => {
  const confirms = (value: unknown) => quizUserInput.safeParse(value).success;

  it("accepts a course and the page's user tag, and gives back exactly those", () => {
    expect(confirms({ courseId: course, user })).toBe(true);
    expect(Object.keys(quizUserInput.parse({ courseId: course, user })).sort()).toEqual([
      "courseId",
      "user",
    ]);
  });

  it("is strict, and refuses a missing or malformed course or tag", () => {
    for (const value of [
      null,
      user,
      { courseId: course },
      { user },
      { courseId: course, user: user.slice(1) },
      { courseId: course, user: `${user.slice(1)}.` },
      { courseId: course, user: 1 },
      { courseId: "../w01", user },
      { courseId: course, user, locale: "en" },
      { courseId: course, user, answers: [0] },
      { courseId: course, user, userId: "someone" },
    ]) {
      expect(confirms(value), JSON.stringify(value)).toBe(false);
    }
  });
});
