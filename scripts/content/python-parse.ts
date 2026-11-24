/**
 * Python's own parser for rule X10, run in a worker thread (assert-scan-worker.mjs).
 * The content's tests reach Python as data: they are parsed and compiled, never
 * executed, so this runs with --no-exec too (docs/decisions/0006 covers running code).
 *
 * Containment: whatever goes wrong inside the thread (Pyodide cannot load, a rejection
 * nobody catches, the interpreter dies on a hostile text, a hang) ends that thread and
 * is seen here as an "error" or "exit" event or a timeout, never by this process.
 */
import { Worker } from "node:worker_threads";
import { PY_ASSERT_SCAN } from "../../src/content/assert-placement";

export type ParseOptions = {
  /** Where Pyodide's files are; the package's own folder by default. For tests. */
  indexURL?: string;
  /** Limit for starting Python, and then for each text. */
  startupMs?: number;
  textMs?: number;
};

type Run = { answers: unknown[]; ready: boolean; failure: string | null };

const workerFile = new URL("./assert-scan-worker.mjs", import.meta.url);

function runWorker(texts: readonly string[], options: ParseOptions): Promise<Run> {
  const { indexURL, startupMs = 60_000, textMs = 10_000 } = options;
  const run: Run = { answers: [], ready: false, failure: null };
  return new Promise((resolve) => {
    let timer: NodeJS.Timeout | undefined;
    let worker: Worker | undefined;
    let settled = false;
    const finish = (failure: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      run.failure = failure;
      void worker?.terminate();
      resolve(run);
    };
    const wait = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => finish(`no answer within ${ms / 1000} seconds`), ms);
    };
    wait(startupMs);
    try {
      worker = new Worker(workerFile, {
        workerData: { scanner: PY_ASSERT_SCAN, texts, indexURL },
        env: {},
        // Pyodide prints its fatal errors; the reason reaches the finding through "error".
        stdout: true,
        stderr: true,
      });
      worker.stdout.resume();
      worker.stderr.resume();
    } catch (error) {
      return finish((error as Error).message);
    }
    worker.on("message", (message: { ready?: true; scan?: unknown }) => {
      if (message.ready) run.ready = true;
      else run.answers.push(message.scan);
      if (run.answers.length === texts.length) finish(null);
      else wait(textMs);
    });
    worker.on("error", (error) => finish(error.message));
    worker.on("exit", () => finish("Python stopped"));
  });
}

/**
 * One answer per text, in order. If Python dies while parsing a text, that text's
 * answer is an error naming why, and a fresh interpreter parses the texts after it, so
 * one hostile text names its own lesson and hides nothing in the others. If Python
 * cannot start at all, this throws: the rule did not run.
 */
export async function parseTestsWithPython(
  texts: readonly string[],
  options: ParseOptions = {},
): Promise<unknown[]> {
  const answers: unknown[] = [];
  let rest = texts;
  while (rest.length > 0) {
    const run = await runWorker(rest, options);
    answers.push(...run.answers);
    if (run.failure === null) break;
    if (!run.ready) throw new Error(`Python could not start: ${run.failure}`);
    const message = run.failure.split("\n")[0]!;
    answers.push({ error: { type: "Python stopped", message, line: null } });
    rest = rest.slice(run.answers.length + 1);
  }
  return answers;
}
