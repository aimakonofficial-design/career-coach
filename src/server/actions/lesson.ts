"use server";
import { now } from "../clock";
import { guard, refuse } from "../guard";
import { lessonInput } from "../lesson-input";

// Every export of this file is an endpoint anyone can call: each is made by guard(), which
// checks the Origin, the session, the input, the limit and course access first. A handler
// gets repositories bound to that user, and puts nothing from its input into an error.

const courseId = (input: { courseId: string }) => input.courseId;
const perMinute = (bucket: string, max: number) => ({ bucket, max, windowSeconds: 60 });

/** Marks a lesson that has no exercise as read, which completes it. */
export const markRead = guard(
  {
    name: "markRead",
    schema: lessonInput,
    limit: perMinute("markRead", 30),
    courseId,
    userTag: (input) => input.user,
  },
  async ({ repos, access, input }) => {
    const found = access.getScreen("en", input.courseId, input.n);
    if (!found) return refuse("not_found");
    if (found.screen.exercise) return refuse("invalid");
    const row = await repos.lessonProgress.markRead(input.courseId, input.n, now());
    return { status: row.status };
  },
);
