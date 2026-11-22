"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { PY_HARNESS } from "@/content/py-harness";
import { parseWorkerMessage, WORKER_URL, type ToWorker } from "@/runner/protocol";

type State = {
  phase: "starting" | "ready" | "unsafe" | "failed";
  version?: string;
  output?: string;
};

// The one program this page runs. Nothing typed, pasted or taken from the address runs here.
const PROGRAM = 'import sys\nprint("Python", sys.version_info.major, "says", sum(range(10)))';

export function RunnerCheck() {
  const t = useTranslations("devRunner");
  const [state, setState] = useState<State>({ phase: "starting" });

  useEffect(() => {
    const worker = new Worker(WORKER_URL, { type: "module" });
    const send = (message: ToWorker) => worker.postMessage(message);
    worker.onerror = () => setState({ phase: "failed" });
    worker.onmessage = (event) => {
      const message = parseWorkerMessage(event.data);
      if (message?.type === "ready") {
        setState({ phase: "ready", version: message.version });
        send({
          type: "run",
          id: 1,
          job: { parts: [{ name: "program", code: PROGRAM, mode: "run" }] },
        });
      } else if (message?.type === "result") {
        const { error, stdout } = message.result;
        setState((now) => ({ ...now, output: error ? `${error.type}: ${error.message}` : stdout }));
      } else if (message?.type === "unsafe" || message?.type === "failed") {
        setState({ phase: message.type });
      }
    };
    send({ type: "init", harness: PY_HARNESS });
    return () => worker.terminate();
  }, []);

  return (
    <>
      <p role="status" data-state={state.phase}>
        {t(state.phase, { version: state.version ?? "" })}
      </p>
      {state.output !== undefined && (
        <section className="flex flex-col gap-2">
          <h2 className="font-medium">{t("output")}</h2>
          <pre className="bg-muted rounded-md p-3 font-mono text-sm break-words whitespace-pre-wrap">
            {state.output}
          </pre>
        </section>
      )}
    </>
  );
}
