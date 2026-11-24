/**
 * The page's side of the probe (plan phase 2, section 4.6), used by /dev/runner only: a
 * worker of its own, never one that runs a learner's program, sent "probe" as its first and
 * only message, and ended after its one answer. Nothing a runner's worker says is read here,
 * and nothing this worker says reaches the runner.
 */
import type { WorkerLike } from "./client";
import { parseProbeMessage, PROBE_VERDICTS, type ProbeVerdict } from "./protocol";

/** Fifteen attempts of at most 5 seconds each, and 2 seconds for the browser's reports. */
export const PROBE_LIMIT_MS = 90_000;

export type ProbeEnd =
  | { kind: "done"; verdicts: ProbeVerdict[] }
  /** The worker broke, said anything but the probe's list, or did not answer in time. */
  | { kind: "failed" }
  /** No worker could be started here. */
  | { kind: "unsupported" };

export function runProbe(createWorker: () => WorkerLike | null): Promise<ProbeEnd> {
  const worker = createWorker();
  if (!worker) return Promise.resolve({ kind: "unsupported" });
  return new Promise((resolve) => {
    const end = (outcome: ProbeEnd) => {
      clearTimeout(timer);
      worker.onmessage = worker.onerror = null;
      worker.terminate();
      resolve(outcome);
    };
    const timer = setTimeout(() => end({ kind: "failed" }), PROBE_LIMIT_MS);
    worker.onerror = (event) => {
      // Handled here, so that it is not an uncaught error of the page.
      event.preventDefault();
      end({ kind: "failed" });
    };
    // Its first message ends it, whatever it is: the list, or a failure.
    worker.onmessage = (event) => {
      const verdicts = parseProbeMessage(event.data);
      end(verdicts ? { kind: "done", verdicts } : { kind: "failed" });
    };
    worker.postMessage({ type: "probe" });
  });
}

/** How many attempts got each verdict, for the sentence that announces the result. */
export function countVerdicts(verdicts: readonly ProbeVerdict[]): Record<ProbeVerdict, number> {
  const counts = Object.fromEntries(PROBE_VERDICTS.map((verdict) => [verdict, 0]));
  for (const verdict of verdicts) counts[verdict] = (counts[verdict] ?? 0) + 1;
  return counts as Record<ProbeVerdict, number>;
}
