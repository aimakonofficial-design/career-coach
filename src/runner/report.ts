import type { Outcome } from "./outcome";

/** What the browser reports of a Run (plan section 4.5): never code, output or error text. */
export type RunReport = { passed: boolean; total: number | null; failedCheck: number | null };

/**
 * The report for a Run that Python took, or null for one it never took (no runner here)
 * and for checks the server cannot take (a total outside 1 to 200). A run that did not
 * reach the checks (its code failed when loaded, it was stopped, it printed too much, the
 * worker broke) is a fail with no total (the architect's ruling of 2026-12-02).
 */
export function runReport(outcome: Outcome): RunReport | null {
  if (outcome.kind === "unavailable") return null;
  const checks = outcome.kind === "result" ? outcome.checks : null;
  if (!checks) return { passed: false, total: null, failedCheck: null };
  if (checks.total < 1 || checks.total > 200) return null;
  const passed = checks.failed === null;
  return { passed, total: checks.total, failedCheck: checks.failed?.check ?? null };
}
