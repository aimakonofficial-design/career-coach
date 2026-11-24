import { describe, expect, it, vi } from "vitest";
import { ProgressRefusal } from "./repositories/lesson-progress";
import { dueReviews } from "./review";

// Plan item V1: which review questions are offered now, and the backfill of a pass whose
// questions were never queued. The repositories are stand-ins; what they do on a real
// database is in src/server/review-actions.db.test.ts.
const now = new Date("2026-11-24T10:00:00.000Z");
const DAY = 86_400_000;
const row = (courseId: string, index: number, changed = false) => ({
  ref: `${courseId}#${index}`,
  courseId,
  index,
  changed,
  dueAt: now,
  intervalDays: 0,
  ease: 2.5,
  repetitions: 0,
  lastReviewedAt: null,
});
type Row = ReturnType<typeof row>;

function deps(
  options: {
    passed?: string[];
    open?: string[];
    held?: string[];
    answered?: number;
    due?: Row[];
    enqueue?: (courseId: string) => Promise<{ added: number }>;
  } = {},
) {
  const calls: string[] = [];
  const reviewItems = {
    courseIds: vi.fn(async () => options.held ?? []),
    removeGone: vi.fn(async (courseId: string) => {
      calls.push(`removeGone ${courseId}`);
      return 0;
    }),
    enqueue: vi.fn(async (courseId: string, dueAt: Date) => {
      calls.push(`enqueue ${courseId} ${dueAt.toISOString()}`);
      return options.enqueue ? options.enqueue(courseId) : { added: 10 };
    }),
    reviewedSince: vi.fn(async (...[]: [Date]) => options.answered ?? 0),
    due: vi.fn(async (...[]: [Date, number, (readonly string[])?]) => options.due ?? []),
    remove: vi.fn(async (ref: string) => {
      calls.push(`remove ${ref}`);
      return true;
    }),
  };
  const passed = options.passed ?? ["w01-a", "w02-b"];
  const quizAttempts = { passedCourseIds: vi.fn(async () => passed) };
  const access = {
    doneCourseIds: vi.fn((ids: readonly string[]) =>
      ids.filter((id) => (options.open ?? passed).includes(id)),
    ),
  };
  return { reviewItems, quizAttempts, access, calls };
}

describe("dueReviews", () => {
  it("offers up to five due questions, earliest first, as references only; from the open courses passed", async () => {
    const due = [0, 1, 2, 3, 4, 5, 6].map((n) => row(n < 4 ? "w01-a" : "w02-b", n));
    const d = deps({ held: ["w01-a", "w02-b"], due });
    const result = await dueReviews(d, now);
    expect(result).toEqual({
      questions: due.slice(0, 5).map(({ ref, courseId, index }) => ({ ref, courseId, index })),
      answeredToday: 0,
    });
    for (const question of result.questions) {
      expect(Object.keys(question).sort()).toEqual(["courseId", "index", "ref"]);
    }
    // Read more than five, so that changed questions removed on the way leave enough.
    expect(d.reviewItems.due).toHaveBeenCalledWith(now, 50, ["w01-a", "w02-b"]);
    expect(d.reviewItems.reviewedSince).toHaveBeenCalledWith(new Date("2026-11-24T00:00:00Z"));
    expect(d.calls).toEqual([]);
  });

  it("assumption N9: five a UTC day, counting the answers already given that day; none asked for once five are given", async () => {
    const due = [0, 1, 2, 3, 4, 5].map((n) => row("w01-a", n));
    const three = await dueReviews(deps({ held: ["w01-a", "w02-b"], due, answered: 3 }), now);
    expect(three.questions.map((q) => q.index)).toEqual([0, 1]);
    expect(three.answeredToday).toBe(3);
    for (const answered of [5, 6]) {
      const d = deps({ held: ["w01-a", "w02-b"], due, answered });
      expect(await dueReviews(d, now)).toEqual({ questions: [], answeredToday: answered });
      expect(d.reviewItems.due).not.toHaveBeenCalled();
    }
    // A minute before midnight UTC counts the day that is ending.
    const late = new Date("2026-11-24T23:59:59.999Z");
    const d = deps({ held: ["w01-a", "w02-b"] });
    await dueReviews(d, late);
    expect(d.reviewItems.reviewedSince).toHaveBeenCalledWith(new Date("2026-11-24T00:00:00Z"));
  });

  it("a question that changed is removed when met and not offered; the next one takes its place", async () => {
    const due = [row("w01-a", 0, true), row("w01-a", 1), row("w01-a", 2, true), row("w01-a", 3)];
    const d = deps({ held: ["w01-a", "w02-b"], due, answered: 3 });
    const result = await dueReviews(d, now);
    expect(result.questions.map((q) => q.ref)).toEqual(["w01-a#1", "w01-a#3"]);
    expect(d.calls).toEqual(["remove w01-a#0", "remove w01-a#2"]);
  });

  it("a course closed to the learner or gone from the content is never asked for; a gone one's questions are removed, a closed one's kept", async () => {
    // w03-gone was passed but is no longer in the content; w04-left is in a track left.
    const d = deps({
      passed: ["w01-a", "w03-gone", "w04-left"],
      open: ["w01-a"],
      held: ["w01-a", "w03-gone", "w04-left"],
    });
    await dueReviews(d, now);
    expect(d.reviewItems.due).toHaveBeenCalledWith(now, 50, ["w01-a"]);
    // The repository removes only a course whose quiz is gone (removeGone keeps the other).
    expect(d.calls).toEqual(["removeGone w03-gone", "removeGone w04-left"]);
    // Nothing open: nothing offered.
    const none = deps({ passed: [], held: [] });
    expect(await dueReviews(none, now)).toEqual({ questions: [], answeredToday: 0 });
  });

  it("backfill: a passed, open course with no question queued is queued now, due a day later; a course already queued is not", async () => {
    const d = deps({ passed: ["w01-a", "w02-b", "w05-e"], held: ["w02-b"] });
    await dueReviews(d, now);
    const tomorrow = new Date(now.getTime() + DAY).toISOString();
    expect(d.calls).toEqual([`enqueue w01-a ${tomorrow}`, `enqueue w05-e ${tomorrow}`]);
    // Nothing queued yet is due now, so the backfill adds nothing to today's questions.
    const quiet = deps({ held: ["w01-a", "w02-b"] });
    await dueReviews(quiet, now);
    expect(quiet.reviewItems.enqueue).not.toHaveBeenCalled();
  });

  it("backfill: a course the repository refuses to queue (no quiz, no pass) is skipped; any other fault is not swallowed", async () => {
    const refusing = deps({
      held: [],
      enqueue: async (courseId) => {
        if (courseId === "w01-a") throw new ProgressRefusal("not_found", "no such quiz");
        return { added: 10 };
      },
    });
    await dueReviews(refusing, now);
    expect(refusing.reviewItems.enqueue).toHaveBeenCalledTimes(2);
    const failing = deps({
      held: [],
      enqueue: async () => {
        throw new Error("connection lost");
      },
    });
    await expect(dueReviews(failing, now)).rejects.toThrow(/connection lost/);
  });
});
