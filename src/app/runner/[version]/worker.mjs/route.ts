import { PYODIDE_VERSION } from "@/runner/protocol";
import { WORKER_SOURCE } from "@/runner/worker-source";
import { getEnv } from "@/server/env";

// The policy names the site's origin, and one build is promoted from staging to
// production: it is read from the environment on every request, never fixed at build time.
export const dynamic = "force-dynamic";

const answer = (status: number, body: string, headers: Record<string, string>) =>
  new Response(body, { status, headers: { "X-Content-Type-Options": "nosniff", ...headers } });
const refusal = (status: number, body: string) =>
  answer(status, body, { "Cache-Control": "no-store", "Content-Type": "text/plain" });

/** APP_ORIGIN, when it is exactly an http(s) origin; null otherwise. Never a fallback. */
function appOrigin(): string | null {
  try {
    const origin = getEnv().APP_ORIGIN;
    const url = new URL(origin);
    return /^https?:$/.test(url.protocol) && url.origin === origin ? origin : null;
  } catch {
    return null;
  }
}

/**
 * The runner's worker script (plan phase 2, section 4.6). The body is a fixed string and
 * the origin comes from APP_ORIGIN alone: nothing in the request (Host, forwarded headers,
 * cookies, the query) is read, except the version segment, which is compared with a
 * constant. No session, no cookie, no CORS header.
 */
export async function GET(_request: Request, context: { params: Promise<{ version: string }> }) {
  const { version } = await context.params;
  if (version !== PYODIDE_VERSION) return refusal(404, "Not found");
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
