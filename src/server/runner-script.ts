import { PYODIDE_VERSION } from "@/runner/protocol";
import { getEnv, isBareOrigin, isLocalStage } from "@/server/env";

const answer = (status: number, body: string, headers: Record<string, string>) =>
  new Response(body, { status, headers: { "X-Content-Type-Options": "nosniff", ...headers } });
// A refusal never carries the worker's policy, and is never to be framed: at the scripts'
// exact addresses next.config.ts does not add the page policy, so it is set here.
const refusal = (status: number, body: string) =>
  answer(status, body, {
    "Cache-Control": "no-store",
    "Content-Type": "text/plain",
    "Content-Security-Policy": "frame-ancestors 'none'",
  });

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

/** Development or test, read now; anything else, or an environment that cannot be read, is not. */
export function localStageNow(): boolean {
  try {
    return isLocalStage(getEnv());
  } catch {
    return false;
  }
}

/**
 * One of the runner's two scripts, the worker and the probe (plan phase 2, section 4.6). The
 * body is a fixed string and the origin comes from APP_ORIGIN alone: nothing in the request
 * (Host, forwarded headers, cookies, the query) is read, except the version segment and the
 * path, which are compared with constants. No session, no cookie, no CORS header.
 */
export async function runnerScript(
  request: Request,
  context: { params: Promise<{ version: string }> },
  address: string,
  body: string,
): Promise<Response> {
  const { version } = await context.params;
  // The segment arrives decoded, so "314%2E0%2E8" would pass as the version; but the page
  // policy (next.config.ts) is kept off this script's exact address only, and would
  // replace the worker's policy on any other spelling. So no other spelling is answered.
  const { pathname } = new URL(request.url);
  const exact = pathname === address || pathname === `${address}/`;
  if (version !== PYODIDE_VERSION || !exact) return notFound();
  const origin = appOrigin();
  if (!origin) return refusal(500, "The runner is not configured");
  return answer(200, body, {
    "Cache-Control": "no-cache",
    "Content-Type": "text/javascript",
    "Content-Security-Policy":
      `default-src 'none'; script-src ${origin}/runner/ ${origin}/pyodide/ 'wasm-unsafe-eval'; ` +
      `connect-src ${origin}/pyodide/; worker-src 'none'`,
  });
}

export const notFound = () => refusal(404, "Not found");
