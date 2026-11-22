"use client";

import { captureMessage } from "@sentry/nextjs";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { PY_HARNESS } from "@/content/py-harness";
import { browserWorker, createRunner, type RunnerState } from "@/runner/client";

// The one program this page runs. Nothing typed, pasted or taken from the address runs here.
const PROGRAM = 'import sys\nprint("Python", sys.version_info.major, "says", sum(range(10)))';

export function RunnerCheck() {
  const t = useTranslations("devRunner");
  const [state, setState] = useState<RunnerState>({ phase: "loading", steps: [], loaded: 0 });
  const [output, setOutput] = useState<string>();

  useEffect(() => {
    const runner = createRunner({
      harness: PY_HARNESS,
      createWorker: browserWorker,
      onState: setState,
      // A fixed sentence and one of two reasons: no code and nothing a program printed.
      onUnsafe: (reason) => captureMessage(`The runner's self-test failed: ${reason}`),
    });
    // It waits for the worker: nothing runs unless the self-test passed.
    void runner.run([{ name: "program", code: PROGRAM, mode: "run" }]).then((end) => {
      if (end.kind !== "result") return;
      const { error, stdout } = end.result;
      // Text only, and never the browser's console: that would travel with error reports.
      setOutput(error ? `${error.type}: ${error.message}` : stdout);
    });
    return () => runner.dispose();
  }, []);

  const phase = state.phase === "loading" ? "starting" : state.phase;
  return (
    <>
      <p role="status" data-state={phase}>
        {t(phase, { version: state.phase === "ready" ? state.version : "" })}
      </p>
      {output !== undefined && (
        <section className="flex flex-col gap-2">
          <h2 className="font-medium">{t("output")}</h2>
          <pre className="bg-muted rounded-md p-3 font-mono text-sm break-words whitespace-pre-wrap">
            {output}
          </pre>
        </section>
      )}
    </>
  );
}
