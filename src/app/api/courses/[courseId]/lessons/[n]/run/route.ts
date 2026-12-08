import { now } from "@/server/clock";
import { guard, refuse } from "@/server/guard";
import { json, readJson, refusal } from "@/server/http";
import { pathNumber, runInput } from "@/server/lesson-input";

/** A report is three fields: a body above this is refused before it is parsed. */
const MAX_BODY_BYTES = 1024;

// The whole write is the guard's handler: Origin, session, validation, the limit of 30 a
// minute in the bucket `recordRun`, course access and the lock; a database error is
// answered `failed` and reported scrubbed.
const record = guard(
  {
    name: "recordRun",
    schema: runInput,
    limit: { bucket: "recordRun", max: 30, windowSeconds: 60 },
    courseId: (input) => input.courseId,
    userTag: (input) => input.user,
  },
  async ({ repos, access, input }) => {
    if (!access.getScreen("en", input.courseId, input.n)) return refuse("not_found");
    // Only an exercise whose tests run in the browser has a Run to report.
    if (!access.getTests("en", input.courseId, input.n)) return refuse("invalid");
    const { passed, total, failedCheck } = input;
    const report = { passed, total, failedCheck };
    const row = await repos.lessonProgress.recordRun(input.courseId, input.n, report, now());
    return { status: row.status, completedAt: row.completedAt?.toISOString() ?? null };
  },
);

/**
 * Records what the learner's browser says a Run did (plan section 4.5): `{ passed, total,
 * failedCheck }` in, `{ status, completedAt }` out. The server did not run the code and
 * cannot: this is a self-report, never proof. It takes no code. A route and not a server
 * action, so that the page can abort a report that hangs without holding later ones (the
 * architect's ruling of 2026-12-02). The time is the server's.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ courseId: string; n: string }> },
) {
  const body = await readJson(request, MAX_BODY_BYTES);
  if (!body.ok) return json(body.status, { error: body.error });
  // The path's ids come last: a body cannot name another lesson.
  const { courseId, n } = await params;
  const result = await record({ ...body.value, courseId, n: pathNumber(n) });
  if (!result.ok) return refusal(result);
  return json(200, result.data);
}
