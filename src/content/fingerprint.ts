/**
 * Content fingerprints (plan for Phase 2, section 5.1). A learner's progress is stored by
 * position (lesson 3, task 2, quiz item 7), so each stored row carries the fingerprint of
 * the content it was made against; a different fingerprint later means the content changed.
 *
 * Always made from the English source, so a translation never changes one. Never made from
 * a solution, an answer, an explanation or the tutor's notes. Server only: a fingerprint is
 * never sent to a browser and never read from a request.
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
 * A lesson, from its English source. With an exercise: the starter and the tests, which
 * are what the learner's saved code and "done" mark depend on. A `torch` exercise: the
 * starter only, because its tests become hidden in Phase 4 and a hash of them would confirm
 * a guessed copy. Without an exercise: the title and the concept as written.
 */
export function screenFingerprint(english: ScreenSource): string {
  const exercise = english.exercise;
  if (!exercise) return fingerprint([english.title, english.concept]);
  // Missing tests are validator error S3, which stops the build before this runs.
  return fingerprint(
    exercise.runtime === "torch" ? [exercise.starter] : [exercise.starter, exercise.tests ?? ""],
  );
}

/** A practice task, from its English source: the title and the starter. */
export const practiceFingerprint = (english: PracticeTaskSource): string =>
  fingerprint([english.title, english.starter]);

/** A quiz item, from its English source: the question, or the code of an output item. */
export const quizItemFingerprint = (english: QuizItemSource): string =>
  fingerprint([Array.isArray(english) ? english[0] : english.code]);
