import { describe, expect, it } from "vitest";
import { reviewInput } from "./review-input";
import { userTag } from "./user-tag";

// Plan item V1: what answerReview accepts, checked by the guard before the flood limit, the
// access check and any read (plan section 6: "`ref` (strict pattern, index 0 to 9), answer").
const course = "w01-python-that-runs-unattended";
const parse = (value: unknown) => reviewInput.safeParse(value);
const ok = (value: unknown) => parse(value).success;
/** The review page's user tag (plan item RV1; security's ruling of 2026-12-13; issue #166). */
const user = userTag("someone");
const base = { ref: `${course}#3`, locale: "en", answer: 2, user };

describe("reviewInput", () => {
  it("accepts a reference, a locale, one answer (an index 0 to 3, text, or none) and the page's user tag; and splits the reference", () => {
    for (const locale of ["en", "ru", "uz"]) expect(ok({ ...base, locale }), locale).toBe(true);
    for (const answer of [0, 3, null, "", "a\nb", "привет \u{1F600}", "x".repeat(2000)]) {
      expect(ok({ ...base, answer }), JSON.stringify(answer).slice(0, 20)).toBe(true);
    }
    expect(parse({ ...base, ref: `${course}#0` }).data).toEqual({
      ref: `${course}#0`,
      courseId: course,
      index: 0,
      locale: "en",
      answer: 2,
      user,
    });
    expect(ok({ ...base, user: "A-_0".repeat(4) })).toBe(true);
    expect(parse({ ...base, ref: "w12-a-b#9" }).data).toMatchObject({
      courseId: "w12-a-b",
      index: 9,
    });
    // The longest reference: a course id of 100 characters.
    expect(ok({ ...base, ref: `w01-${"a".repeat(96)}#9` })).toBe(true);
  });

  it("refuses a reference that is not exactly `<course id>#<0 to 9>`", () => {
    for (const ref of [
      `${course}#10`,
      `${course}#-1`,
      `${course}#a`,
      `${course}#`,
      course,
      `#1`,
      `W01-a#1`,
      `w01-a-#1`,
      `w01_a#1`,
      ` ${course}#1`,
      `${course}#1 `,
      `${course}#1\n`,
      `${course}#1#2`,
      `w01-${"a".repeat(97)}#9`,
      "",
      3,
      null,
      ["w01-a#1"],
    ]) {
      expect(ok({ ...base, ref }), JSON.stringify(ref).slice(0, 40)).toBe(false);
    }
  });

  it("refuses an answer without the page's user tag, or with one of another form (plan item RV1)", () => {
    expect(user).toMatch(/^[\w-]{16}$/);
    for (const tag of [undefined, null, "", user.slice(1), `${user}x`, `${user.slice(1)}=`]) {
      expect(ok({ ...base, user: tag }), String(tag)).toBe(false);
    }
    for (const tag of [`${user.slice(1)}.`, `${user.slice(1)} `, 16, ["x".repeat(16)]]) {
      expect(ok({ ...base, user: tag }), String(tag)).toBe(false);
    }
  });

  it("refuses an answer the quiz would refuse, and a missing field", () => {
    for (const answer of [4, -1, 1.5, "x".repeat(2001), "a\u0000", "\ud800", true, [0], {}]) {
      expect(ok({ ...base, answer }), JSON.stringify(answer).slice(0, 20)).toBe(false);
    }
    for (const key of ["ref", "locale", "answer", "user"]) {
      const value: Record<string, unknown> = { ...base };
      delete value[key];
      expect(ok(value), key).toBe(false);
    }
    expect(ok({ ...base, locale: "de" })).toBe(false);
  });

  it("is strict: a verdict, a schedule, a time, a fingerprint, a user id or any other field refuses it", () => {
    for (const extra of [
      { correct: true },
      { quality: 5 },
      { reviewedAt: "2026-11-24T00:00:00Z" },
      { dueAt: "2030-01-01T00:00:00Z" },
      { intervalDays: 36500 },
      { ease: 10 },
      { itemHash: "x" },
      { contentHash: "x" },
      { userId: "someone" },
      { courseId: course },
      { index: 1 },
    ]) {
      expect(ok({ ...base, ...extra }), JSON.stringify(extra)).toBe(false);
    }
  });
});
