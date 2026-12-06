import { POST } from "@/app/api/courses/[courseId]/lessons/[n]/run/route";

/** A refusal or an answer, in the shape the `recordRun` action had. */
export type RunAnswer =
  | { ok: true; data: { status: string; completedAt: string | null } }
  | { ok: false; error: string; retryAt?: string };

/**
 * The run route, called as the lesson page calls it: a JSON POST to the lesson's path with
 * the three fields in the body (the architect's ruling of 2026-12-02). Its answer is turned
 * back into the action's `{ ok, data }` or `{ ok, error }`, so the cases written for the
 * action read the same. The guard reads the Origin from the test's own `next/headers` mock;
 * `origin` is put on the request too.
 */
export async function recordRun(
  input: { courseId: string; n: number } & Record<string, unknown>,
  origin: string,
): Promise<RunAnswer> {
  const { courseId, n, ...body } = input;
  const request = new Request(`${origin}/api/courses/${courseId}/lessons/${n}/run`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify(body),
  });
  const response = await POST(request, { params: Promise.resolve({ courseId, n: String(n) }) });
  const answer = (await response.json()) as Record<string, unknown>;
  return response.ok
    ? { ok: true, data: answer as { status: string; completedAt: string | null } }
    : ({ ok: false, ...answer } as RunAnswer);
}
