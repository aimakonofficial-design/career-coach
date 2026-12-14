import { guard } from "@/server/guard";
import { json, readJson, refusal } from "@/server/http";
import { projectInput } from "@/server/project-input";

/** JSON bodies above this are refused before they are parsed (plan item J1b-1b). */
const MAX_BODY_BYTES = 16 * 1024;

// The whole write is the guard's handler: Origin, session, validation, limit and course
// access come first, and an error from the database is reported by the guard, scrubbed.
const saveProject = guard(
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

/**
 * Ticks, unticks, links or clears the link of one item of the learner's own project checklist
 * (plan section 7.4; decision 0027, P3 and P4), and answers the whole checklist. Not on a
 * locked course. Self-reported: a tick or a link proves nothing (section 4.5). A route and
 * not an action so that the page can abort a save that does not answer.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ courseId: string }> },
) {
  const body = await readJson(request, MAX_BODY_BYTES);
  if (!body.ok) return json(body.status, { error: body.error });
  // The path's id comes last: a body cannot name another course.
  const { courseId } = await params;
  const result = await saveProject({ ...body.value, courseId });
  return result.ok ? json(200, result.data) : refusal(result);
}
