import { PYODIDE_VERSION, WORKER_URL } from "@/runner/protocol";
import { WORKER_SOURCE } from "@/runner/worker-source";
import { getEnv, isBareOrigin } from "@/server/env";

// The policy names the site's origin, and one build is promoted from staging to
// production: it is read from the environment on every request, never fixed at build time.
export const dynamic = "force-dynamic";

const answer = (status: number, body: string, headers: Record<string, string>) =>
  new Response(body, { status, headers: { "X-Content-Type-Options": "nosniff", ...headers } });
const refusal = (status: number, body: string) =>
  answer(status, body, { "Cache-Control": "no-store", "Content-Type": "text/plain" });

/**
 * APP_ORIGIN, when it is exactly an http(s) origin; null otherwise. Never a fallback. The
 * environment's own check is repeated here, on the value about to be written into the
 * policy: a character that could split it must never get that far.
 */
function appOrigin(): string | null {
  try {
    const origin = getEnv().APP_ORIGIN;
    return isBareOrigin(origin) ? origin : null;
  } catch {
    return null;
  }
}

/**
 * The runner's worker script (plan phase 2, section 4.6). The body is a fixed string and
 * the origin comes from APP_ORIGIN alone: nothing in the request (Host, forwarded headers,
 * cookies, the query) is read, except the version segment and the path, which are compared
 * with constants. No session, no cookie, no CORS header.
 */
export async function GET(request: Request, context: { params: Promise<{ version: string }> }) {
  const { version } = await context.params;
  // The segment arrives decoded, so "314%2E0%2E8" would pass as the version; but the page
  // policy (next.config.ts) is kept off this script's exact address only, and would
  // replace the worker's policy on any other spelling. So no other spelling is answered.
  const { pathname } = new URL(request.url);
  const exact = pathname === WORKER_URL || pathname === `${WORKER_URL}/`;
  if (version !== PYODIDE_VERSION || !exact) return refusal(404, "Not found");
  const origin = appOrigin();
  if (!origin) return refusal(500, "The runner is not configured");
  return answer(200, WORKER_SOURCE, {
    "Cache-Control": "no-cache",
    "Content-Type": "text/javascript",
    "Content-Security-Policy":
      `default-src 'none'; script-src ${origin}/runner/ ${origin}/pyodide/ 'wasm-unsafe-eval'; ` +
      `connect-src ${origin}/pyodide/; worker-src 'none'`,
  });
}
