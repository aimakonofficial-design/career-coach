import { POST } from "@/app/api/courses/[courseId]/project/route";

/** A refusal or an answer, in the shape the `saveProject` action had (plan item J1a). */
export type ProjectAnswer =
  | { ok: true; data: { key: string; done: boolean; href: string | null }[] }
  | { ok: false; error: string; retryAt?: string };

const ORIGIN = "https://app.example.test";

/**
 * A POST to the project route as the project page sends it (plan item J1b-1b), with `body`
 * sent as given. The guard reads the Origin from the test's own `next/headers` mock; it is
 * put on the request too.
 */
export function postProject(
  courseId: string,
  body: string,
  headers: Record<string, string> = { "content-type": "application/json" },
): Promise<Response> {
  const request = new Request(`${ORIGIN}/api/courses/${courseId}/project`, {
    method: "POST",
    headers: { origin: ORIGIN, ...headers },
    body,
  });
  return POST(request, { params: Promise.resolve({ courseId }) });
}

/**
 * The project route, called as the page calls it: a JSON POST to the course's path with the
 * rest of the input in the body. Its answer is turned back into the action's `{ ok, data }`
 * or `{ ok, error }`, so the cases written for the action read the same.
 */
export async function saveProject(
  input: { courseId: string } & Record<string, unknown>,
): Promise<ProjectAnswer> {
  const { courseId, ...body } = input;
  const response = await postProject(courseId, JSON.stringify(body));
  const answer = (await response.json()) as unknown;
  return response.ok
    ? { ok: true, data: answer as { key: string; done: boolean; href: string | null }[] }
    : ({ ok: false, ...(answer as object) } as ProjectAnswer);
}
