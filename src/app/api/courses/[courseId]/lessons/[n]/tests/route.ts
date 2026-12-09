import { authorize } from "@/server/guard";
import { json, refusal } from "@/server/http";
import { pathNumber, testsInput } from "@/server/lesson-input";
import { userTag } from "@/server/user-tag";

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
 * is the same 404. The tests are the English ones; their messages are in `locale`. The page's
 * user tag, in the `x-user-tag` header, is answered on a 200 only, by whether it is the
 * session's user's (`same`), so that a page rendered for someone else knows at once (L3b-2b-1).
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ courseId: string; n: string }> },
) {
  const { courseId, n } = await params;
  const locale = new URL(request.url).searchParams.get("locale");
  const allowed = await authorize(options, { courseId, n: pathNumber(n), locale });
  if (!allowed.ok) return refusal(allowed, { hide: true });

  const { access, input, userId } = allowed.context;
  const tests = access.getTests(input.locale, input.courseId, input.n);
  if (!tests) return refusal({ error: "not_found" });
  const tag = request.headers.get("x-user-tag") ?? "";
  const same = /^[\w-]{16}$/.test(tag) ? { same: tag === userTag(userId) } : {};
  return json(200, { tests: tests.tests, testMessages: tests.testMessages, ...same });
}
