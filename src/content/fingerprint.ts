/**
 * Content fingerprints (plan for Phase 2, section 5.1; decision 0012). A learner's progress
 * is stored by position (lesson 3, task 2, quiz item 7), so each stored row carries the
 * fingerprint of the content it was made against; a different fingerprint later means the
 * content changed in a way that counts.
 *
 * Always made from the English source, so a translation never changes one. What counts is
 * the owner's rule: a lesson's tests, solution and starter; a quiz item's code, answers,
 * options and correct index. Wording never does. Server only: a fingerprint holds a hash of
 * a solution or of an answer, so it is never sent to a browser, never read from a request,
 * and never written to an export, a log or an error report.
 */
import { createHash } from "node:crypto";
import type { PracticeTaskSource, QuizItemSource, ScreenSource } from "./types";

/**
 * The first 16 hex characters (lower case) of the SHA-256 of the parts. Each part is
 * written as its length in UTF-8 bytes in decimal, a colon, then its UTF-8 bytes
 * (`["ab", "c"]` is hashed as `2:ab1:c`), so no two different lists give the same input.
 * The text is taken exactly as the JSON file holds it: nothing is trimmed and line endings
 * are not normalised, as nowhere else in the content pipeline.
 */
export function fingerprint(parts: readonly string[]): string {
  const hash = createHash("sha256");
  for (const part of parts) {
    const bytes = Buffer.from(part, "utf8");
    hash.update(`${bytes.length}:`, "utf8").update(bytes);
  }
  return hash.digest("hex").slice(0, 16);
}

/**
 * A lesson, from its English source: the tests, the solution and the starter of its
 * exercise, whatever its `runtime`. A lesson without an exercise has nothing that counts as
 * a change, so it has no fingerprint: null.
 *
 * Each field is written after its name, and a field that is absent is left out with its
 * name, so absent tests and empty tests give different values. (Absent tests are validator
 * error S3, which stops the build before this runs.)
 */
export function screenFingerprint(english: ScreenSource): string | null {
  const exercise = english.exercise;
  if (!exercise) return null;
  return fingerprint([
    ...(exercise.tests === undefined ? [] : ["tests", exercise.tests]),
    ...["solution", exercise.solution],
    ...["starter", exercise.starter],
  ]);
}

/** A practice task, from its English source: the title and the starter. */
export const practiceFingerprint = (english: PracticeTaskSource): string =>
  fingerprint([english.title, english.starter]);

/**
 * A quiz item, from its English source. An output item: its code and its accepted answers,
 * in the order written. A multiple-choice item, which has neither: its four options, in
 * order, and its correct index. The question's wording and the explanation are not part of
 * it. The kind comes first and each list after its length, so no output item and no choice
 * item can give the same value, however their texts are split.
 */
export const quizItemFingerprint = (english: QuizItemSource): string =>
  Array.isArray(english)
    ? fingerprint([
        "choice",
        ...["options", String(english[1].length), ...english[1]],
        ...["correctIndex", String(english[2])],
      ])
    : fingerprint([
        "output",
        ...["code", english.code],
        ...["answers", String(english.answers.length), ...english.answers],
      ]);
