import { PROBE_SOURCE } from "@/runner/probe-source";
import { PROBE_URL } from "@/runner/protocol";
import { localStageNow, notFound, runnerScript } from "@/server/runner-script";

// The stage and the origin are read on every request, never fixed at build time: the same
// build answers 404 here on staging and production.
export const dynamic = "force-dynamic";

/**
 * The probe script (plan phase 2, section 4.6), under the worker's rules and with the
 * worker's policy on its own response, on development and test stages only.
 */
export async function GET(request: Request, context: { params: Promise<{ version: string }> }) {
  if (!localStageNow()) return notFound();
  return runnerScript(request, context, PROBE_URL, PROBE_SOURCE);
}
