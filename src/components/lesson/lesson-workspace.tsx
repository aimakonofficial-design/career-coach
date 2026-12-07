"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { PY_HARNESS } from "@/content/py-harness";
import { reportMessage } from "@/lib/sentry-client";
import { cn } from "@/lib/utils";
import { browserWorker, createRunner, type Runner, type RunnerState } from "@/runner/client";
import { consoleLines, type ConsoleLine } from "@/runner/console-lines";
import { outcomeOf, type Outcome } from "@/runner/outcome";
import { runReport } from "@/runner/report";
import type { LiveOutput } from "@/runner/stream";
import { usePassed } from "./lesson-pass";

type Props = {
  courseId: string;
  n: number;
  locale: string;
  /** The learner's saved code, else the starter: typed or pasted from then on, nothing else. */
  code: string;
  /** The saved code's version: 0 before the first save (plan section 4.4). */
  version: number;
  completed: boolean;
  /** Lessons of the course completed before this page, and how many it has. */
  done: number;
  total: number;
  lang?: string;
};
type Tests = { tests: string; testMessages: Record<string, string> };

/** How long a save or a report may take: then it is aborted, and the learner told. */
const WAIT_MS = 8_000;
/** A POST's answer, or why none came. */
type Sent = { ok: boolean; body: { [key: string]: unknown } } | "unreached" | "unanswered";
const TONE = { ok: "text-console-ok", bad: "text-console-bad", dim: "text-console-dim", plain: "" };

/**
 * The right pane of a lesson with an exercise (plan phase 2, sections 4.2 and 7.1 to 7.2):
 * the editor, Run, the console and the verdict. The code and the hidden tests run only in
 * the runner's worker in this browser. The server gets the code (the code route, with every
 * Run) and what the run reported (the run route), never a line of what it printed. Everything
 * from a run is rendered as text.
 */
export function LessonWorkspace(props: Props) {
  const { courseId, n } = props;
  const t = useTranslations("lesson");
  const refusal = useTranslations("refusal");
  const { passed, pass } = usePassed();
  const [code, setCode] = useState(props.code);
  const [phase, setPhase] = useState<RunnerState["phase"]>("loading");
  const [unsupported, setUnsupported] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [lines, setLines] = useState<ConsoleLine[]>([]);
  // What the program printed: streamed while it runs, then the result's (section 4.2).
  const [shown, setShown] = useState<LiveOutput>();
  const [notes, setNotes] = useState<string[]>([]);
  const [done, setDone] = useState<number>();
  const [runCount, setRunCount] = useState(0);
  // Run is disabled until the page has hydrated: a press before then would do nothing.
  const [hydrated, setHydrated] = useState(false);
  // Whether a worker was ready before: the "about 6 MB, the first time" line is then wrong.
  const [warm, setWarm] = useState(false);
  const runner = useRef<Runner | null>(null);
  const tests = useRef<Tests | null>(null);
  const busy = useRef(false);
  /** The number of the latest Run. */
  const runs = useRef(0);
  const final = useRef<RunnerState["phase"]>("loading");
  const version = useRef(props.version);
  /** The saves, one after another, so each is made from the version the last one gave. */
  const saving = useRef<Promise<void>>(Promise.resolve());
  /** The code of saves that got no answer since the last one confirmed: maybe stored. */
  const unconfirmed = useRef<string[]>([]);
  /** The page has gone: nothing is started or shown after that. */
  const gone = useRef(false);

  const said = (code: unknown) =>
    refusal(typeof code === "string" && refusal.has(code) ? code : "failed");
  /** A note for the Run `id`, shown only while it is the latest. */
  const note = (id: number, text: string) => {
    if (id === runs.current) setNotes((all) => [...all, text]);
  };
  const ensure = () =>
    (runner.current ??= createRunner({
      harness: PY_HARNESS,
      createWorker: browserWorker,
      onState: (state) => {
        setPhase((final.current = state.phase));
        if (state.phase === "ready") setWarm(true);
      },
      // A fixed sentence and one of two reasons: no code and nothing a program printed.
      onUnsafe: (reason) => reportMessage(`The runner's self-test failed: ${reason}`),
    }));

  /** The hidden tests, asked for once; null, with the reason noted, when they cannot be had. */
  async function loadTests(): Promise<Tests | string> {
    try {
      const answer = await fetch(
        `/api/courses/${courseId}/lessons/${n}/tests?locale=${props.locale}`,
      );
      const body = (await answer.json()) as Partial<Tests> & { error?: unknown };
      if (answer.ok && typeof body.tests === "string") {
        return (tests.current = { tests: body.tests, testMessages: { ...body.testMessages } });
      }
      // An older browser sends no fetch metadata: it is told it is not supported (section 9).
      if (body.error === "no_fetch_metadata") setUnsupported(true);
      return body.error === "failed" || !refusal.has(String(body.error))
        ? t("testsFailed")
        : said(body.error);
    } catch {
      return t("testsFailed");
    }
  }

  useEffect(() => {
    gone.current = false;
    setHydrated(true);
    // Python is fetched when the page is idle, or, to spare a metered connection, at the
    // first focus in the editor (section 4.2).
    const saveData = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
    const idle = window.requestIdleCallback ?? ((then: () => void) => setTimeout(then, 1));
    if (!saveData) idle(() => gone.current || ensure());
    void loadTests();
    return () => {
      gone.current = true;
      runner.current?.dispose();
      runner.current = null;
    };
    // Once per lesson page: the runner and the tests are this lesson's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // With Run withdrawn (an unsupported browser), Next is the one filled button (plan 8).
  const withdrawn = unsupported || phase === "unsupported";
  useEffect(() => {
    if (withdrawn) pass();
  }, [withdrawn, pass]);

  useEffect(() => {
    if (!waiting) return;
    setSeconds(0);
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [waiting]);

  /**
   * POSTs JSON to one of the lesson's routes, aborted after `WAIT_MS` (the architect's ruling
   * of 2026-12-02), also while its body is read: the answer, or why none came. Never resent.
   */
  async function send(route: "code" | "run", payload: unknown): Promise<Sent> {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), WAIT_MS);
    try {
      const response = await fetch(`/api/courses/${courseId}/lessons/${n}/${route}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: stop.signal,
      });
      const body = await response.json().catch((error: unknown) => {
        if (stop.signal.aborted) throw error;
        return {};
      });
      return { ok: response.ok, body };
    } catch {
      return stop.signal.aborted ? "unanswered" : "unreached";
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Saves the code for the Run `id`, after any save still on its way, from the version the
   * server last confirmed (plan section 4.4). One that gets no answer is told; the code stays
   * in the editor and the next Run saves it. Such a save may still have been stored, raising
   * the version: a 409 that returns the code of one of them is this page's own save, so its
   * version is taken and the save is sent once more. Any other 409 (another tab or device
   * saved) shows its sentence and is not resolved here: the conflict line is L3's.
   */
  function save(id: number, text: string) {
    saving.current = saving.current.then(async () => {
      let answer = await send("code", { code: text, baseVersion: version.current });
      if (
        typeof answer !== "string" &&
        answer.body.error === "conflict" &&
        typeof answer.body.version === "number" &&
        typeof answer.body.code === "string" &&
        unconfirmed.current.includes(answer.body.code)
      ) {
        version.current = answer.body.version;
        unconfirmed.current = [];
        answer = await send("code", { code: text, baseVersion: version.current });
      }
      if (gone.current) return;
      if (typeof answer === "string") {
        // Each text kept once, and none dropped: every unanswered save went out from the same
        // version, so the one the server stored can be any of them, the oldest included.
        if (!unconfirmed.current.includes(text))
          unconfirmed.current = [...unconfirmed.current, text];
        return note(id, t(answer === "unreached" ? "codeUnreached" : "codeUnsaved"));
      }
      if (answer.ok && typeof answer.body.version === "number") {
        version.current = answer.body.version;
        unconfirmed.current = [];
      } else note(id, said(answer.body.error));
    });
  }

  /**
   * What the browser saw, for the learner's own record: not proof (section 4.5). Sent once,
   * after the verdict is shown and Run is free again, to the run route; the next Run sends
   * its own. Only Next and the done card wait for the server. A recorded pass fills Next
   * whatever has run since; notes and the done card belong to the latest Run. A report still
   * on its way when the page goes is lost (L3's queued pass covers it).
   */
  async function report(outcome: Outcome, id: number) {
    const sent = runReport(outcome);
    if (!sent) return;
    const answer = await send("run", sent);
    if (gone.current) return;
    if (typeof answer === "string") return note(id, t(answer));
    if (!answer.ok) return note(id, said(answer.body.error));
    if (sent.passed && answer.body.status === "completed") {
      pass();
      if (id === runs.current) setDone(props.done + (props.completed ? 0 : 1));
    }
  }

  // Only a press of Run starts a run (section 4.3). Run is free again as soon as the
  // browser has the verdict; the report to the server follows on its own.
  async function run() {
    if (busy.current) return;
    busy.current = true;
    const id = ++runs.current;
    setWaiting(true);
    setLines([]);
    setShown(undefined);
    setNotes([]);
    setDone(undefined);
    save(id, code);
    let outcome: Outcome | undefined;
    try {
      outcome = await runOnce();
    } finally {
      busy.current = false;
      setWaiting(false);
      setRunCount(id);
    }
    if (outcome && !gone.current) void report(outcome, id);
  }

  async function runOnce() {
    const found = tests.current ?? (await loadTests());
    if (typeof found === "string") return void setLines([{ text: found, code: false, bad: true }]);
    if (gone.current) return;
    const python = ensure();
    python.retry(); // after "Python could not be loaded" only; otherwise nothing
    const parts = [
      { name: "program", code, mode: "run" as const },
      { name: "tests", code: found.tests, mode: "checks" as const },
    ];
    const outcome = outcomeOf(await python.run(parts, setShown));
    // A stopped run keeps what it printed with its sentence; after a crash there is none.
    if (outcome.kind === "result") setShown(outcome);
    else if (outcome.kind !== "timeout" && outcome.kind !== "flood") setShown(undefined);
    // Nothing ran because Python cannot run here: which of the two, from the runner.
    const lost = final.current === "unsafe" ? "unsafe" : final.current === "failed" && "loadFailed";
    const why = outcome.kind === "unavailable" && lost;
    setLines(why ? [{ key: why, tone: "bad" }] : consoleLines(outcome, found.testMessages));
    return outcome;
  }

  const [head, ...rest] = lines;
  // Section titles of the lesson panes (tokens.md 2.2), as on the rest of the page.
  const heading = "text-foreground text-base font-bold";
  // tokens.md 2.5: a 2px --foreground outline, 2px away.
  const focus =
    "focus-visible:outline-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid";
  const line = (item: ConsoleLine, index: number) =>
    "key" in item ? (
      <p key={index} className={TONE[item.tone]}>
        {item.key === "noInput"
          ? t.rich("console.noInput", { code: (chunks) => <code lang="en">{chunks}</code> })
          : t(`console.${item.key}`, item.values)}
      </p>
    ) : "label" in item ? (
      <p key={index} className="flex gap-2 pl-4">
        <span className="text-console-dim w-20 flex-none">{t(`console.${item.label}`)}</span>
        <span lang="en" className="min-w-0 wrap-anywhere">
          {item.text}
        </span>
      </p>
    ) : (
      <p
        key={index}
        lang={item.code ? "en" : undefined}
        className={cn(
          item.code && "pl-4",
          item.bad && TONE.bad,
          "wrap-anywhere whitespace-pre-wrap",
        )}
      >
        {item.text}
      </p>
    );
  const loading = waiting && phase === "loading" && !warm;

  return (
    <div
      className="bg-muted -mx-4 flex min-w-0 flex-col gap-3 px-4 py-6 lg:mx-0 lg:rounded-lg"
      data-testid="workspace"
    >
      <h2 id="code-title" className={heading}>
        {t("code")}
      </h2>
      <textarea
        aria-labelledby="code-title"
        lang={props.lang}
        className={cn(
          "border-border-strong bg-background min-h-44 w-full rounded-lg border p-3 font-mono text-base",
          focus,
        )}
        rows={Math.min(24, code.split("\n").length + 2)}
        wrap="off"
        value={code}
        onChange={(event) => setCode(event.target.value)}
        onFocus={() => void ensure()}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
      />
      {/* An unsupported browser gets a notice and no Run (decision 0013 item 6). */}
      {withdrawn ? (
        <p role="alert" className="border-danger bg-danger-soft text-danger rounded-lg border p-3">
          {refusal("no_fetch_metadata")}
        </p>
      ) : (
        <Button
          variant={passed ? "outline" : "default"}
          // After a pass Run is the prototype's .btn-run: a 2px --foreground outline.
          className={cn(
            // Disabled: a white button with a visible edge, dimmed by colour, not opacity, so it
            // keeps its shape on the grey pane and the focus outline keeps its full strength.
            "aria-disabled:bg-background aria-disabled:text-muted-foreground h-11 self-start px-6 font-semibold",
            passed
              ? "border-foreground aria-disabled:border-foreground border-2"
              : "aria-disabled:border-border-strong",
          )}
          onClick={run}
          disabled={waiting || !hydrated}
          focusableWhenDisabled
        >
          {t("run")}
        </Button>
      )}
      <noscript>
        <p className="text-sm">{t("noscript")}</p>
      </noscript>
      <h2 id="console-title" className={heading}>
        {t("console.title")}
      </h2>
      <section
        aria-labelledby="console-title"
        className="bg-console text-console-foreground min-h-24 rounded-lg p-3 font-mono text-sm"
        data-testid="console"
        data-runs={runCount}
      >
        {/* What the program printed: a log that is not read out line by line. */}
        <div role="log" aria-live="off" className="wrap-anywhere whitespace-pre-wrap">
          {shown?.stdout.text}
          {/* Error output is labelled, not told apart by colour alone. */}
          {shown?.stderr.text && (
            <span className="text-console-dim">
              <span className="block">{t("console.stderr")}</span>
              {shown.stderr.text}
            </span>
          )}
        </div>
        {(shown?.stdout.cut || shown?.stderr.cut) && (
          <p className="text-console-dim">{t("console.cut")}</p>
        )}
        {/* The verdict, announced once. */}
        <div role="status" data-verdict>
          {loading ? (
            <p>
              {t.rich("console.loading", {
                seconds,
                count: (chunks) => <span aria-hidden="true">{chunks}</span>,
              })}
            </p>
          ) : waiting ? (
            <p className="text-console-dim">{t("console.running")}</p>
          ) : head ? (
            line(head, 0)
          ) : (
            <p className="text-console-dim">{t("console.nothingRun")}</p>
          )}
        </div>
        {!waiting && rest.map((item, index) => line(item, index + 1))}
      </section>
      {/* Refusals and the done card: one polite region, there from the start. */}
      <div aria-live="polite" className="flex flex-col gap-3" data-notes>
        {done !== undefined && (
          <p className="border-success bg-success-soft text-success rounded-lg border p-3 font-semibold">
            {t("done", { n, done, total: props.total })}
          </p>
        )}
        {notes.map((text, index) => (
          <p key={index} className="text-danger text-sm">
            {text}
          </p>
        ))}
      </div>
    </div>
  );
}
