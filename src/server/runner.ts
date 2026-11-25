import "server-only";

// The torch runner (SPEC section 6; plan for Phase 2, section 4.2 and item A2). A learner's
// code runs in exactly two places: Pyodide in their own browser, and an isolated container
// that Phase 4 builds. Never here, nor anywhere else in the web app's server. Until that
// container exists, this stub is the whole of it.

/** What a run on the container answers. Phase 4 adds the outcomes of a real run. */
export type ServerRun = { status: "not_configured" };

/**
 * Hands a torch exercise's run to the container runner. There is none yet, so the answer
 * is always "not configured", and the job is dropped unread: its code is not run, logged,
 * kept or sent anywhere.
 */
export async function runInContainer(job: { readonly code: string }): Promise<ServerRun> {
  void job;
  return { status: "not_configured" };
}
