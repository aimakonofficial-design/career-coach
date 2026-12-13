"use server";
import { guard } from "../guard";
import { projectInput } from "../project-input";

// Every export of this file is an endpoint anyone can call: each is made by guard(), which
// checks the Origin, the session, the input, the limit and course access first. A handler
// gets repositories bound to that user, and puts nothing from its input into an error.

/**
 * Ticks, unticks, links or clears the link of one item of the learner's own project checklist
 * (plan section 7.4; decision 0027, P3 and P4), and answers the whole checklist. Not on a
 * locked course. Self-reported: a tick or a link proves nothing (section 4.5).
 */
export const saveProject = guard(
  {
    name: "saveProject",
    schema: projectInput,
    limit: { bucket: "saveProject", max: 30, windowSeconds: 60 },
    courseId: (input) => input.courseId,
    // A page rendered for another user of this browser stores nothing (issue #166).
    userTag: (input) => input.user,
  },
  async ({ repos, input: { courseId, key, done, href } }) =>
    repos.projects.save(courseId, [
      { key, ...(done !== undefined && { done }), ...(href !== undefined && { href }) },
    ]),
);
