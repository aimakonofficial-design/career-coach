"use server";
import { now } from "../clock";
import { guard, refuse } from "../guard";
import { lessonInput, runInput } from "../lesson-input";

// Every export of this file is an endpoint anyone can call: each is made by guard(), which
// checks the Origin, the session, the input, the limit and course access first. A handler
// gets repositories bound to that user, and puts nothing from its input into an error.

const courseId = (input: { courseId: string }) => input.courseId;
const perMinute = (bucket: string, max: number) => ({ bucket, max, windowSeconds: 60 });

/**
 * Records what the learner's browser says a Run did. The server did not run the code and
 * cannot: this is a self-report, never proof that the code passes (plan section 4.5). It
 * takes no code; the code is saved by the code route, and the two may arrive in either
 * order (docs/plans/phase-2.md, section 4.4). The time is the server's.
 */
export const recordRun = guard(
  { name: "recordRun", schema: runInput, limit: perMinute("recordRun", 30), courseId },
  async ({ repos, access, input }) => {
    const found = access.getScreen("en", input.courseId, input.n);
    if (!found) return refuse("not_found");
    // Only an exercise whose tests run in the browser has a Run to report.
    const exercise = found.screen.exercise;
    if (!exercise || exercise.tests === null || exercise.runtime === "torch") {
      return refuse("invalid");
    }
    const { passed, total, failedCheck } = input;
    const report = { passed, total, failedCheck };
    const row = await repos.lessonProgress.recordRun(input.courseId, input.n, report, now());
    return { status: row.status, completedAt: row.completedAt?.toISOString() ?? null };
  },
);

/** Marks a lesson that has no exercise as read, which completes it. */
export const markRead = guard(
  { name: "markRead", schema: lessonInput, limit: perMinute("markRead", 30), courseId },
  async ({ repos, access, input }) => {
    const found = access.getScreen("en", input.courseId, input.n);
    if (!found) return refuse("not_found");
    if (found.screen.exercise) return refuse("invalid");
    const row = await repos.lessonProgress.markRead(input.courseId, input.n, now());
    return { status: row.status };
  },
);
