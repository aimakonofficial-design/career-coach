import { authorize } from "@/server/guard";
import { json, refusal } from "@/server/http";
import { pathNumber, testsInput } from "@/server/lesson-input";

export const dynamic = "force-dynamic";

const options = {
  name: "lessonTests",
  schema: testsInput,
  limit: { bucket: "lessonTests", max: 120, windowSeconds: 60 },
  courseId: (input: { courseId: string }) => input.courseId,
};

/**
 * The hidden tests of one exercise, for the learner's browser to run (plan for Phase 2,
 * section 4.1): only to a signed-in learner who may open the course, never for a torch
 * exercise, never cached. Every reason for "no" but the limit and an unsupported browser
 * is the same 404. The tests are the English ones; their messages are in `locale`.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ courseId: string; n: string }> },
) {
  const { courseId, n } = await params;
  const locale = new URL(request.url).searchParams.get("locale");
  const allowed = await authorize(options, { courseId, n: pathNumber(n), locale });
  if (!allowed.ok) return refusal(allowed, { hide: true });

  const { access, input } = allowed.context;
  const exercise = access.getScreen(input.locale, input.courseId, input.n)?.screen.exercise;
  if (!exercise || exercise.tests === null || exercise.runtime === "torch") {
    return refusal({ error: "not_found" });
  }
  return json(200, { tests: exercise.tests, testMessages: exercise.testMessages });
}
