import { describe, expect, it } from "vitest";
import { nextReview, QUALITY, SM2, sm2, type Sm2State } from "./sm2";

// Plan item V1: SM-2 as the plan sets it (assumption N11: a right answer is quality 4, a
// wrong one quality 2). Pure: no clock, no database.
const DAY = 86_400_000;
const fresh: Sm2State = { intervalDays: 0, ease: 2.5, repetitions: 0 };
const at = new Date("2026-11-24T18:30:00.000Z");

/** A deterministic sequence of booleans, so a failure can be replayed. */
function* answers(seed: number, count: number) {
  let x = seed >>> 0 || 1;
  for (let i = 0; i < count; i += 1) {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    yield x % 3 !== 0; // two in three right
  }
}

describe("sm2", () => {
  it("assumption N11: right is quality 4, wrong is quality 2", () => {
    expect(QUALITY).toEqual({ right: 4, wrong: 2 });
    expect(SM2).toEqual({
      startEase: 2.5,
      minEase: 1.3,
      maxEase: 10,
      maxIntervalDays: 36_500,
      maxRepetitions: 10_000,
    });
  });

  it("the first intervals: 1 day, then 6, then the previous interval times the ease, rounded", () => {
    const seen: Sm2State[] = [];
    let state = fresh;
    for (let i = 0; i < 6; i += 1) {
      state = sm2(state, QUALITY.right);
      seen.push(state);
    }
    expect(seen).toEqual([
      { intervalDays: 1, ease: 2.5, repetitions: 1 },
      { intervalDays: 6, ease: 2.5, repetitions: 2 },
      { intervalDays: 15, ease: 2.5, repetitions: 3 },
      { intervalDays: 38, ease: 2.5, repetitions: 4 }, // 37.5 rounds up
      { intervalDays: 95, ease: 2.5, repetitions: 5 },
      { intervalDays: 238, ease: 2.5, repetitions: 6 }, // 237.5 rounds up
    ]);
  });

  it("every grade changes the ease by SM-2's formula; the interval uses the ease before the change", () => {
    const after = (quality: number) =>
      sm2({ intervalDays: 10, ease: 2.5, repetitions: 3 }, quality);
    expect(after(5)).toEqual({ intervalDays: 25, ease: 2.6, repetitions: 4 });
    expect(after(4)).toEqual({ intervalDays: 25, ease: 2.5, repetitions: 4 });
    expect(after(3)).toEqual({ intervalDays: 25, ease: 2.36, repetitions: 4 });
    // Below 3 is a lapse: the repetitions start again and the next review is a day later.
    expect(after(2)).toEqual({ intervalDays: 1, ease: 2.18, repetitions: 0 });
    expect(after(1)).toEqual({ intervalDays: 1, ease: 1.96, repetitions: 0 });
    expect(after(0)).toEqual({ intervalDays: 1, ease: 1.7, repetitions: 0 });
  });

  it("a lapse resets the repetitions; the next right answers start again at 1 and 6 days, with the lower ease", () => {
    let state: Sm2State = { intervalDays: 95, ease: 2.5, repetitions: 5 };
    state = sm2(state, QUALITY.wrong);
    expect(state).toEqual({ intervalDays: 1, ease: 2.18, repetitions: 0 });
    state = sm2(state, QUALITY.right);
    expect(state).toEqual({ intervalDays: 1, ease: 2.18, repetitions: 1 });
    state = sm2(state, QUALITY.right);
    expect(state).toEqual({ intervalDays: 6, ease: 2.18, repetitions: 2 });
    state = sm2(state, QUALITY.right);
    expect(state).toEqual({ intervalDays: 13, ease: 2.18, repetitions: 3 }); // 13.08
  });

  it("the ease never falls below 1.3, however many lapses", () => {
    const eases: number[] = [];
    let state = fresh;
    for (let i = 0; i < 6; i += 1) {
      state = sm2(state, QUALITY.wrong);
      eases.push(state.ease);
    }
    expect(eases).toEqual([2.18, 1.86, 1.54, 1.3, 1.3, 1.3]);
    expect(sm2({ intervalDays: 1, ease: 1.3, repetitions: 0 }, 0).ease).toBe(1.3);
    // A right answer at the floor still moves the interval on.
    expect(sm2({ intervalDays: 6, ease: 1.3, repetitions: 2 }, QUALITY.right)).toEqual({
      intervalDays: 8, // 7.8
      ease: 1.3,
      repetitions: 3,
    });
  });

  it("large repetition counts: the interval stops at 36,500 days, the repetitions at 10,000, the ease at 10", () => {
    expect(sm2({ intervalDays: 36_500, ease: 10, repetitions: 10_000 }, 5)).toEqual({
      intervalDays: 36_500,
      ease: 10,
      repetitions: 10_000,
    });
    expect(sm2({ intervalDays: 20_000, ease: 2.5, repetitions: 40 }, QUALITY.right)).toEqual({
      intervalDays: 36_500,
      ease: 2.5,
      repetitions: 41,
    });
    let state = fresh;
    for (let i = 0; i < 200; i += 1) state = sm2(state, 5);
    expect(state).toEqual({ intervalDays: 36_500, ease: 10, repetitions: 200 });
  });

  it("a stored state out of bounds is brought inside them, never past the database's limits", () => {
    // An interval of 0 at the third repetition (not written by this code) still moves on a day.
    expect(sm2({ intervalDays: 0, ease: 2.5, repetitions: 2 }, QUALITY.right).intervalDays).toBe(1);
    expect(sm2({ intervalDays: 5, ease: 2.5, repetitions: 2 }, QUALITY.right).intervalDays).toBe(
      13,
    );
    expect(sm2({ intervalDays: 10, ease: 0.5, repetitions: 3 }, QUALITY.right)).toEqual({
      intervalDays: 13,
      ease: 1.3,
      repetitions: 4,
    });
    expect(sm2({ intervalDays: 10, ease: 99, repetitions: 3 }, QUALITY.right).ease).toBe(10);
    expect(sm2({ intervalDays: 10, ease: Number.NaN, repetitions: 3 }, QUALITY.right).ease).toBe(
      2.5,
    );
    expect(sm2({ intervalDays: 99_999, ease: 2.5, repetitions: -4 }, QUALITY.right)).toEqual({
      intervalDays: 1,
      ease: 2.5,
      repetitions: 1,
    });
  });

  it("refuses a quality that is not a whole number from 0 to 5", () => {
    for (const quality of [-1, 6, 2.5, Number.NaN]) {
      expect(() => sm2(fresh, quality), String(quality)).toThrow(/quality/);
    }
  });

  it("no drift: over thousands of reviews the ease stays a whole number of hundredths, inside its bounds, and the same sequence gives the same state", () => {
    for (const seed of [1, 7, 42, 2026, 99_991]) {
      let state = fresh;
      for (const right of answers(seed, 5000)) {
        state = sm2(state, right ? QUALITY.right : QUALITY.wrong);
        expect(Number.isInteger(state.intervalDays)).toBe(true);
        expect(state.intervalDays).toBeGreaterThanOrEqual(1);
        expect(state.intervalDays).toBeLessThanOrEqual(36_500);
        expect(state.ease).toBeGreaterThanOrEqual(1.3);
        expect(state.ease).toBeLessThanOrEqual(2.5);
        // Exactly the number written with two decimals: no 2.1799999999999997.
        expect(state.ease).toBe(Number(state.ease.toFixed(2)));
        expect(Number.isInteger(state.repetitions)).toBe(true);
        expect(state.repetitions).toBeLessThanOrEqual(5000);
      }
      let replay = fresh;
      for (const right of answers(seed, 5000)) {
        replay = sm2(replay, right ? QUALITY.right : QUALITY.wrong);
      }
      expect(replay).toEqual(state);
    }
    // All-right and all-wrong runs end where the formula says.
    let up = fresh;
    for (let i = 0; i < 1000; i += 1) up = sm2(up, QUALITY.right);
    expect(up).toEqual({ intervalDays: 36_500, ease: 2.5, repetitions: 1000 });
    let down = fresh;
    for (let i = 0; i < 1000; i += 1) down = sm2(down, QUALITY.wrong);
    expect(down).toEqual({ intervalDays: 1, ease: 1.3, repetitions: 0 });
  });
});

describe("nextReview", () => {
  it("a right answer is quality 4 and a wrong one quality 2; the next review is whole days of 24 hours after the answer", () => {
    expect(nextReview(fresh, true, at)).toEqual({
      intervalDays: 1,
      ease: 2.5,
      repetitions: 1,
      dueAt: new Date(at.getTime() + DAY),
    });
    const sixth = { intervalDays: 6, ease: 2.5, repetitions: 2 };
    expect(nextReview(sixth, true, at)).toEqual({
      intervalDays: 15,
      ease: 2.5,
      repetitions: 3,
      dueAt: new Date(at.getTime() + 15 * DAY),
    });
    expect(nextReview(sixth, false, at)).toEqual({
      intervalDays: 1,
      ease: 2.18,
      repetitions: 0,
      dueAt: new Date(at.getTime() + DAY),
    });
    // The longest interval ends exactly 36,500 days after the answer.
    const longest = nextReview({ intervalDays: 36_500, ease: 2.5, repetitions: 9 }, true, at);
    expect(longest.dueAt.getTime() - at.getTime()).toBe(36_500 * DAY);
  });
});
