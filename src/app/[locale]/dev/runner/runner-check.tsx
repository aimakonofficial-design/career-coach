"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { reportMessage } from "@/lib/sentry-client";
import { NO_INPUT, PY_HARNESS } from "@/content/py-harness";
import { browserWorker, createRunner, type Runner, type RunnerState } from "@/runner/client";
import { outcomeOf, type Outcome } from "@/runner/outcome";
import {
  PYODIDE_LOAD_BYTES,
  servedImportNotLoaded,
  type SelfTestStep,
} from "@/runner/protocol";
import type { LiveOutput } from "@/runner/stream";

// What the box holds at first. Code comes from typing or pasting here and from nowhere
// else (never the address or another window), and runs only when Run is pressed.
const STARTER = 'import sys\nprint("Python", sys.version_info.major, "says", sum(range(10)))';
const STEP_KEYS = {
  control: "control",
  refused: "refused",
  "control-again": "controlAgain",
} as const;

export function RunnerCheck() {
  const t = useTranslations("devRunner");
  const [state, setState] = useState<RunnerState>({
    phase: "loading",
    steps: [],
    loaded: 0,
    again: false,
  });
  const [steps, setSteps] = useState<readonly SelfTestStep[]>([]);
  const [version, setVersion] = useState("");
  const [code, setCode] = useState(STARTER);
  const [waiting, setWaiting] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>();
  // What the program printed so far (R3): capped and coalesced by the client.
  const [live, setLive] = useState<LiveOutput>();
  // After Retry nothing is ready until a worker says so, whatever was ready before.
  const [retried, setRetried] = useState(false);
  const runner = useRef<Runner | null>(null);
  const busy = useRef(false);
  const runButton = useRef<HTMLButtonElement>(null);
  const codeBox = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const made = createRunner({
      harness: PY_HARNESS,
      createWorker: browserWorker,
      onState: (next) => {
        setState(next);
        if (next.phase === "ready") setVersion(next.version);
        if (next.phase === "ready") setRetried(false);
        if (next.phase === "loading" && (next.steps.length > 0 || !next.again))
          setSteps(next.steps);
      },
      // A fixed sentence and one of two reasons: no code and nothing a program printed.
      onUnsafe: (reason) => reportMessage(`The runner's self-test failed: ${reason}`),
    });
    runner.current = made;
    return () => made.dispose();
  }, []);

  async function run() {
    if (!runner.current || busy.current) return;
    busy.current = true;
    setWaiting(true);
    setOutcome(undefined);
    setLive(undefined);
    // It waits for a worker if none is ready. What comes back is shown as text only, and
    // never written to the browser's console: that would travel with an error report.
    const end = await runner.current.run([{ name: "program", code, mode: "run" }], setLive);
    setOutcome(outcomeOf(end));
    setWaiting(false);
    busy.current = false;
  }

  // Retry leaves the page when pressed: focus goes to Run, or to the code if Run cannot be used.
  function retry() {
    setRetried(true);
    flushSync(() => runner.current?.retry());
    (runButton.current?.disabled ? codeBox.current : runButton.current)?.focus();
  }

  // What the status line says. The next worker starting after a Run is not news: the line
  // stays "ready" (Run works, and waits for it) unless a Run is waiting for that worker.
  const warming = state.phase === "loading" && state.again && !retried;
  const shown = warming ? (waiting ? "preparing" : "ready") : state.phase;
  const timedOut = state.phase === "failed" && state.reason === "timeout";
  const percent =
    state.phase === "loading"
      ? Math.min(99, Math.floor((100 * state.loaded) / PYODIDE_LOAD_BYTES))
      : 0;
  const stopped = ["unsupported", "unsafe", "failed"].includes(state.phase);
  // The result is the source of truth; until it comes, and after a timeout or a flood, what
  // was printed so far is shown. After a failure there is nothing to show (ended.failed).
  const output =
    outcome?.kind === "result"
      ? outcome
      : !outcome || ["timeout", "flood"].includes(outcome.kind)
        ? live
        : undefined;
  const cut = output !== undefined && (output.stdout.cut || output.stderr.cut);
  // A served package (numpy, W1) that did not load: Python's line, and what to do.
  const notLoaded = outcome?.kind === "result" ? servedImportNotLoaded(outcome.error) : null;

  return (
    <>
      {/* Announced once per state: the percentage beside it changes and is not announced. */}
      <div className="flex flex-wrap gap-x-1">
        <p role="status" data-state={shown}>
          {t(timedOut ? "failedTimeout" : shown, { version })}
        </p>
        {shown === "loading" && <p data-progress>{t("progress", { percent })}</p>}
      </div>
      {state.phase === "failed" && (
        <Button className="h-11 self-start px-4" onClick={retry}>
          {t("retry")}
        </Button>
      )}
      {steps.length > 0 && (
        <ol aria-label={t("selfTest")} className="text-muted-foreground list-decimal pl-6 text-sm">
          {steps.map((step) => (
            <li key={step} data-step={step}>
              {t(`steps.${STEP_KEYS[step]}`)}
            </li>
          ))}
        </ol>
      )}
      <label className="flex flex-col gap-2 font-medium">
        {t("code")}
        <textarea
          ref={codeBox}
          className="border-input min-h-40 w-full rounded-lg border bg-transparent p-3 font-mono text-base font-normal"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
        />
      </label>
      {/* While a run is in flight Run keeps focus (aria-disabled, clicks ignored); in a final state it is disabled. */}
      <Button
        ref={runButton}
        className="h-11 self-start px-6 aria-disabled:opacity-50"
        onClick={run}
        disabled={waiting || stopped}
        focusableWhenDisabled={!stopped}
      >
        {t("run")}
      </Button>
      {outcome && outcome.kind !== "result" && (
        <p data-outcome={outcome.kind}>{t(`ended.${outcome.kind}`)}</p>
      )}
      {/* One section from the first streamed line to the result, so nothing is mounted again.
          The consoles are not live regions: output is never read out line by line. */}
      {output && (
        <section
          className="flex flex-col gap-2"
          data-outcome={outcome?.kind === "result" ? "result" : undefined}
        >
          <h2 className="font-medium">{t("output")}</h2>
          <pre
            data-console="stdout"
            tabIndex={0}
            role="region"
            aria-label={t("output")}
            className="bg-muted max-h-96 overflow-y-auto rounded-md p-3 font-mono text-sm break-words whitespace-pre-wrap"
          >
            {output.stdout.text}
          </pre>
          {output.stderr.text !== "" && (
            <>
              <h2 className="font-medium">{t("errors")}</h2>
              <pre
                data-console="stderr"
                tabIndex={0}
                role="region"
                aria-label={t("errors")}
                className="bg-muted max-h-96 overflow-y-auto rounded-md p-3 font-mono text-sm break-words whitespace-pre-wrap"
              >
                {output.stderr.text}
              </pre>
            </>
          )}
          {outcome?.kind === "result" && outcome.error && (
            <p data-python-error={outcome.error.type}>
              <span lang="en" className="font-mono text-sm break-words">
                {outcome.error.type}: {outcome.error.message}
              </span>
              {outcome.error.line !== null && ` (${t("errorLine", { line: outcome.error.line })})`}
            </p>
          )}
          {/* Reading the keyboard (issue #106): Python's line above, and what to do instead. */}
          {outcome?.kind === "result" && outcome.error?.type === NO_INPUT && (
            <p data-no-input>{t("noInput")}</p>
          )}
          {notLoaded !== null && (
            <p data-package-not-loaded>{t("packageNotLoaded", { name: notLoaded })}</p>
          )}
        </section>
      )}
      {/* Always on the page and empty until a run is cut, so the notice is announced once. */}
      <p aria-live="polite" data-cut-notice>
        {cut && <span data-cut>{t("cut")}</span>}
      </p>
    </>
  );
}
