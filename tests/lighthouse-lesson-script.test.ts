import { afterEach, describe, expect, it, vi } from "vitest";

// scripts/ci/lighthouse-lesson.ts runs the step when it is imported: here the step is replaced,
// so that what the script does with its result (the exit code) can be seen. Nothing starts.
const step = vi.hoisted(() => ({ result: Promise.resolve<string[]>([]) }));
vi.mock("dotenv/config", () => ({}));
vi.mock("../scripts/ci/lighthouse-step", async (original) => ({
  ...(await original<typeof import("../scripts/ci/lighthouse-step")>()),
  lessonLighthouse: () => step.result,
}));

/** Imports the script afresh with `result` as the step's, and returns the exit code it set. */
async function run(result: Promise<string[]>) {
  step.result = result;
  vi.resetModules();
  await import("../scripts/ci/lighthouse-lesson");
  await new Promise((done) => setImmediate(done));
  return process.exitCode;
}

describe("scripts/ci/lighthouse-lesson.ts", () => {
  const before = process.exitCode;
  afterEach(() => {
    process.exitCode = before;
    vi.restoreAllMocks();
  });

  it("sets the exit code from finish(): 0 only when the step found nothing", async () => {
    const out = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const err = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    expect(await run(Promise.resolve([]))).toBe(0);
    expect(out).toHaveBeenCalledWith(
      "Lighthouse ran signed in on the lesson and path pages; the session is removed.\n",
    );
    expect(await run(Promise.resolve(["a problem"]))).toBe(1);
    expect(err).toHaveBeenCalledWith(
      "Lighthouse on the lesson and path pages failed:\na problem\n",
    );
  });

  it("exits 1 when the step itself throws", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await run(Promise.reject(new Error("no database")))).toBe(1);
    expect(error).toHaveBeenCalledWith(
      "Lighthouse on the lesson and path pages could not run: no database",
    );
  });
});
