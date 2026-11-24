// The SM-2 schedule for spaced review (plan for Phase 2, item V1). Pure: no clock, no
// database. The ease is kept in whole hundredths, so no rounding error builds up however
// many times a question is reviewed, and every bound is one the database's CHECKs accept.

/** A review question's schedule, as `review_items` stores it. */
export type Sm2State = { intervalDays: number; ease: number; repetitions: number };

/** Assumption N11: the review asks right or wrong, read as these SM-2 grades. */
export const QUALITY = { right: 4, wrong: 2 } as const;

/** SM-2's starting ease and its floor; the rest are the bounds of `review_items`. */
export const SM2 = {
  startEase: 2.5,
  minEase: 1.3,
  maxEase: 10,
  maxIntervalDays: 36_500,
  maxRepetitions: 10_000,
} as const;

const DAY_MS = 86_400_000;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
/** A stored number as a whole number inside its bounds; `fallback` when it is not a number. */
const whole = (value: number, min: number, max: number, fallback: number) =>
  Number.isFinite(value) ? clamp(Math.round(value), min, max) : fallback;

/**
 * SM-2 (Wozniak, 1990) for one answer of quality 0 to 5. At 3 or more: the first interval
 * is 1 day, the second 6, then the previous interval times the ease (the ease before this
 * answer), rounded half up. Below 3: a lapse, so the repetitions start again and the next
 * review is a day later. Then, for every grade, the ease changes by
 * 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02) and never falls below 1.3.
 */
export function sm2(state: Sm2State, quality: number): Sm2State {
  if (!Number.isInteger(quality) || quality < 0 || quality > 5) {
    throw new RangeError("sm2: quality must be a whole number from 0 to 5");
  }
  const { minEase, maxEase, startEase, maxIntervalDays, maxRepetitions } = SM2;
  const ease = whole(state.ease * 100, minEase * 100, maxEase * 100, startEase * 100);
  const interval = whole(state.intervalDays, 0, maxIntervalDays, 0);
  const repetitions = whole(state.repetitions, 0, maxRepetitions, 0);

  let nextInterval = 1;
  let nextRepetitions = 0;
  if (quality >= 3) {
    if (repetitions === 1) nextInterval = 6;
    // Whole numbers only: interval * ease is in hundredths, plus a half, divided down.
    else if (repetitions > 1) nextInterval = Math.floor((interval * ease + 50) / 100);
    nextRepetitions = Math.min(repetitions + 1, maxRepetitions);
  }
  const miss = 5 - quality;
  const nextEase = clamp(ease + 10 - miss * (8 + miss * 2), minEase * 100, maxEase * 100);
  return {
    intervalDays: clamp(nextInterval, 1, maxIntervalDays),
    ease: nextEase / 100,
    repetitions: nextRepetitions,
  };
}

/**
 * The schedule after a review answered right or wrong at `reviewedAt` (the server's clock):
 * due whole days of 24 hours later.
 */
export function nextReview(
  state: Sm2State,
  right: boolean,
  reviewedAt: Date,
): Sm2State & { dueAt: Date } {
  const next = sm2(state, right ? QUALITY.right : QUALITY.wrong);
  return { ...next, dueAt: new Date(reviewedAt.getTime() + next.intervalDays * DAY_MS) };
}
