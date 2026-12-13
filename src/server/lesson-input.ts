import { z } from "zod";
import { locales } from "@/i18n/locales";

// What the lesson actions and routes accept (plan for Phase 2, sections 4.4, 4.5 and 6).
// Every object is strict: a field that is not listed, a fingerprint for instance, refuses
// the request. An id is checked for its form only; the access layer says if it exists.

/** The form of a course id, as content/schemas has it, and at most 100 characters. */
export const courseId = z.string().regex(/^(?=.{1,100}$)w[0-9]{2}-[a-z0-9]+(-[a-z0-9]+)*$/);
const n = z.number().int().min(1).max(9999);
/** A page's user tag (src/server/user-tag.ts), sent with each write of a lesson or quiz page. */
export const user = z.string().regex(/^[\w-]{16}$/);

/** A lesson number from a path: digits only, or NaN, which no schema here accepts. */
export const pathNumber = (text: string) => (/^[1-9][0-9]{0,3}$/.test(text) ? Number(text) : NaN);

/**
 * The limit on stored code, in Unicode code points: what the database's CHECK counts
 * (`char_length`), not UTF-16 units and not bytes. An emoji is one.
 */
export const MAX_CODE_POINTS = 50_000;

/**
 * Why a value cannot be stored as code, or null when it can. Text only; at most
 * MAX_CODE_POINTS; no U+0000, which Postgres cannot store in text; no unpaired surrogate,
 * which the database would silently turn into U+FFFD (so the learner would get back code
 * they did not write). Checked before any repository call, so none of the three reaches
 * the database.
 */
export function codeProblem(value: unknown): "invalid" | "too_large" | "bad_characters" | null {
  if (typeof value !== "string") return "invalid";
  // A string has at most as many code points as UTF-16 units, and at least half as many:
  // count them only between the two bounds, so a long body is refused without a copy.
  if (value.length > 2 * MAX_CODE_POINTS) return "too_large";
  if (value.length > MAX_CODE_POINTS && [...value].length > MAX_CODE_POINTS) return "too_large";
  if (value.includes("\u0000") || !value.isWellFormed()) return "bad_characters";
  return null;
}

/** The code route's input: the path's ids, and `code` and `baseVersion` from the body. */
export const saveCodeInput = z.strictObject({
  courseId,
  n,
  code: z.string().refine((value) => codeProblem(value) === null),
  baseVersion: z.number().int().min(0).max(2_147_483_647),
  user,
});

/**
 * What the browser says a Run did. `failedCheck` is the number of the first check that
 * failed; null on a pass, and also on a fail that no numbered check caused (the learner's
 * code raised, a setup step raised, or the run was stopped). `total` is null, and then only
 * on a fail with no failed check, when the run did not reach the checks (the architect's
 * ruling of 2026-12-02). Nothing here is proof.
 */
export const runInput = z
  .strictObject({
    courseId,
    n,
    passed: z.boolean(),
    total: z.number().int().min(1).max(200).nullable(),
    failedCheck: z.number().int().min(1).nullable(),
    user,
  })
  .refine(({ passed, total, failedCheck }) =>
    total === null
      ? !passed && failedCheck === null
      : failedCheck === null || (!passed && failedCheck <= total),
  );

export const lessonInput = z.strictObject({ courseId, n, user });

/** `runOnServer`'s input: the lesson and the code, held to the same rules as saved code. */
export const serverRunInput = z.strictObject({
  courseId,
  n,
  code: z.string().refine((value) => codeProblem(value) === null),
});

export const testsInput = z.strictObject({ courseId, n, locale: z.enum(locales) });
