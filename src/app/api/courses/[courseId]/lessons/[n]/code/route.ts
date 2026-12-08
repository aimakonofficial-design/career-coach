import { guard, refuse } from "@/server/guard";
import { json, readJson, refusal } from "@/server/http";
import { codeProblem, pathNumber, saveCodeInput } from "@/server/lesson-input";

/** JSON bodies above this are refused before they are parsed (plan section 4.4). */
const MAX_BODY_BYTES = 256 * 1024;

// The whole write is the guard's handler: Origin, session, validation, limit and course
// access come first, and an error from the database is reported by the guard, scrubbed.
const save = guard(
  {
    name: "saveLessonCode",
    schema: saveCodeInput,
    limit: { bucket: "lessonCode", max: 60, windowSeconds: 60 },
    courseId: (input) => input.courseId,
    userTag: (input) => input.user,
  },
  async ({ repos, access, input }) => {
    const found = access.getScreen("en", input.courseId, input.n);
    if (!found) return refuse("not_found");
    if (!found.screen.exercise) return refuse("invalid");
    return repos.lessonProgress.saveCode(input.courseId, input.n, input.code, input.baseVersion);
  },
);

/**
 * Saves the learner's code for a lesson: `{ code, baseVersion }` in, `{ version }` out, or
 * 409 with the newer code when the row has moved on since `baseVersion`. A route and not
 * an action so that the save on page hide can use `keepalive`. The code is stored as text
 * and is never run, logged or put into an error.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ courseId: string; n: string }> },
) {
  const body = await readJson(request, MAX_BODY_BYTES);
  if (!body.ok) return json(body.status, { error: body.error });
  // Told apart from other bad input so that the learner can be told what to change.
  const problem = codeProblem(body.value.code);
  if (problem === "too_large") return json(413, { error: problem });
  if (problem === "bad_characters") return json(400, { error: problem });

  // The path's ids come last: a body cannot name another lesson.
  const { courseId, n } = await params;
  const result = await save({ ...body.value, courseId, n: pathNumber(n) });
  if (!result.ok) return refusal(result);
  const { saved, version } = result.data;
  if (saved) return json(200, { version });
  return json(409, { error: "conflict", version, code: result.data.code });
}
