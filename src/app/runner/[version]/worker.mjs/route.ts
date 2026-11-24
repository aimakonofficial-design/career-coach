import { WORKER_URL } from "@/runner/protocol";
import { WORKER_SOURCE } from "@/runner/worker-source";
import { runnerScript } from "@/server/runner-script";

// The policy names the site's origin, and one build is promoted from staging to
// production: it is read from the environment on every request, never fixed at build time.
export const dynamic = "force-dynamic";

/** The runner's worker script (plan phase 2, section 4.6), with the policy that confines it. */
export async function GET(request: Request, context: { params: Promise<{ version: string }> }) {
  return runnerScript(request, context, WORKER_URL, WORKER_SOURCE);
}
