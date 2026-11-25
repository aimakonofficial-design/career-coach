"use server";
import { guard, refuse } from "../guard";
import { serverRunInput } from "../lesson-input";
import { runInContainer } from "../runner";

// Every export of this file is an endpoint anyone can call: each is made by guard(), which
// checks the Origin, the session, the input, the limit and course access first. A handler
// puts nothing from its input into an error, a log or a repository.

/**
 * Run for a torch exercise (plan for Phase 2, sections 4.2 and 6). Such a lesson never runs
 * in the browser; its code goes to the container runner, which Phase 4 builds, so for now
 * the answer is `{ status: "not_configured" }`. Refused (`invalid`) for any other lesson.
 * The code is handed to the runner and to nothing else: it is not logged and not stored.
 */
export const runOnServer = guard(
  {
    name: "runOnServer",
    schema: serverRunInput,
    limit: { bucket: "runOnServer", max: 10, windowSeconds: 60 },
    courseId: (input) => input.courseId,
  },
  async ({ access, input }) => {
    // The runtime is the English screen's, as the compiled content has it everywhere.
    const found = access.getScreen("en", input.courseId, input.n);
    if (!found) return refuse("not_found");
    if (found.screen.exercise?.runtime !== "torch") return refuse("invalid");
    return runInContainer({ code: input.code });
  },
);
