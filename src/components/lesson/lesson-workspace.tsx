"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { useRouter } from "@/i18n/navigation";
import { PY_HARNESS } from "@/content/py-harness";
import { reportMessage } from "@/lib/sentry-client";
import { tagParts } from "@/lib/tag-parts";
import { markStored } from "@/components/fresh-on-return";
import { cn } from "@/lib/utils";
import { browserWorker, createRunner, type Runner, type RunnerState } from "@/runner/client";
import { consoleLines, type ConsoleLine } from "@/runner/console-lines";
import * as device from "@/runner/drafts";
import type { Halt, Tell } from "@/runner/lesson-sync";
import { outcomeOf } from "@/runner/outcome";
import type { LiveOutput } from "@/runner/stream";
import { CodeEditor } from "./code-editor";
import { LessonChangedNote, type Used } from "./lesson-changed-note";
import { LessonConsole } from "./lesson-console";
import { offlineLine } from "./offline";
import { usePassed } from "./lesson-pass";
import { useLessonSync } from "./use-lesson-sync";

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
  /** Names this user's keys on the device, and no one else's (plan 4.4). */
  user: string;
  /** Set when the exercise changed since the lesson was completed or started (ruling D2). */
  changed?: { note: "recheck" | "changed"; starter: { code: string; lang?: string } };
};
type Tests = { tests: string; testMessages: Record<string, string> };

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
  const { passed, pass, setCopy } = usePassed();
  const router = useRouter();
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
  const runButton = useRef<HTMLButtonElement>(null);
  const tests = useRef<Tests | null>(null);
  const final = useRef<RunnerState["phase"]>("loading");
  const editor = useRef<HTMLTextAreaElement>(null);
  // This device's copy of the lesson (plan 4.4), and whether the browser keeps one at all.
  const storage = useRef<Storage | null>(null);
  // The first render's user, as the sync's: a refresh under another session must not move
  // this page's draft under that user's name (qa M1 on #171).
  const [user] = useState(props.user);
  const [keys] = useState(() => device.deviceKeys(user, courseId, n));
  const [storageOff, setStorageOff] = useState(false);
  // Read after the page has gone, when no render follows: a ref, not the state.
  const noDraft = useRef(false);
  const lastCaret = useRef(0);
  const keepsNothing = () => {
    noDraft.current = true;
    setStorageOff(true);
  };
  const [conflict, setConflict] = useState<device.Newer | null>(null);
  const [halted, setHalted] = useState<Halt | null>(null);
  const [pauseLine, setPauseLine] = useState<string | null>(null);
  // The last Run's console from an earlier visit to this lesson on this device.
  const [restored, setRestored] = useState<device.KeptConsole>();
  // Read once, like `user`: the refresh after a Run does not take the note away (ruling D2.2);
  // a pass recorded here takes the re-check's.
  const [changed, setChanged] = useState(props.changed);
  // The browser's own word on the connection (designer, L3b-2b-2), and a pass queued on the
  // device while it was off: its card until the server records it.
  const [online, setOnline] = useState(true);
  const [queued, setQueued] = useState(false);
  const [doneHere, setDoneHere] = useState(false);
  // The undo of "Use the starting code", until the next edit, Run, or conflict answer.
  const [used, setUsed] = useState<Used | null>(null);
  const stoppedLine = useRef<HTMLParagraphElement>(null);
  // The latest Run, one at a time, and its save and report (plan 7.1).
  const base = `/api/courses/${courseId}/lessons/${n}`;
  const sync = useLessonSync(base, props.version, props.code, user);

  const said = (code: unknown) =>
    refusal(typeof code === "string" && refusal.has(code) ? code : "failed");
  const tell: Tell = {
    lesson: (key) => t(key),
    refusal: said,
    note: (text) => setNotes((all) => [...all, text]),
    completed: (latest) => {
      pass();
      setChanged((was) => (was?.note === "recheck" ? undefined : was));
      if (latest) setDone(props.done + (props.completed ? 0 : 1));
    },
    // The card in place of the done card until the queued pass is recorded (designer, line 3);
    // Next waits for the server (#131; the architect's addendum).
    queued: (latest) => {
      if (noDraft.current) return false;
      if (latest) setDoneHere(true);
      return true;
    },
    // Drops the router's cached pages (Back would show them as they were); this page's
    // state is kept (issue #157). After the page has gone, the mark alone: the course and path
    // pages read it (`FreshOnReturn`), a lesson page shown by Back its draft (L3b-2b-1); with
    // no draft on this device, the refresh still, though it fetches the page opened again.
    stored: (refresh) => {
      markStored();
      if (refresh || noDraft.current) router.refresh();
    },
    changed: () => {
      // The caret last seen: after the page has gone the editor is not there (M1 on #174).
      const at = (lastCaret.current = editor.current?.selectionStart ?? lastCaret.current);
      const { conflict, halted } = sync.now;
      // A stopped page, or one holding a conflict, saves nothing after a pause: no promise.
      if (halted || conflict) setPauseLine(null);
      // Another user's session, or a sign-out: this page's draft goes too, so that the removal
      // by that user's page or the clearing stands (issue #166; L3b-2a). The line tells the
      // learner to copy the code.
      const store = storage.current;
      // Gone, the page hears no clearing: only a draft still kept takes the pass, and only the
      // pass; a removed one stays removed, with no refresh (round 2 of #174).
      if (sync.gone) {
        const { passed, queued } = sync.draft(at);
        if (store && device.updateKept(store, keys.draft, passed, queued) === false) keepsNothing();
        return;
      }
      if (halted && halted !== "signed_out") {
        store?.removeItem(keys.draft);
        store?.removeItem(keys.console);
      } else if (store && !device.write(store, keys.draft, sync.draft(at))) {
        // The console's copy goes first: the draft matters more (L3b-2b-1).
        store.removeItem(keys.console);
        if (!device.write(store, keys.draft, sync.draft(at))) keepsNothing();
      }
      setConflict(conflict);
      setHalted(halted);
      setQueued(sync.now.queued);
      // The bar's line says a copy is kept only while one is (designer, L3b-2b-2).
      setCopy(halted && halted !== "signed_out" ? "gone" : noDraft.current ? "none" : "kept");
    },
    // Others' copies go only once the server has shown this page's user is the session's: a
    // page shown again from the router's cache may be another user's (security SF5 on #171).
    ours: () => {
      if (storage.current) device.removeOthers(storage.current, user);
    },
    // One line, replaced by a later failure, gone with an accepted save (designer, state 1).
    pause: setPauseLine,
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
      // The tag in a header, never the address; the answer says only whether it is the
      // session's user's (L3b-2b-1).
      const answer = await fetch(
        `/api/courses/${courseId}/lessons/${n}/tests?locale=${props.locale}`,
        { headers: { "x-user-tag": user } },
      );
      const body = (await answer.json()) as Partial<Tests> & { error?: unknown; same?: unknown };
      if (answer.ok && typeof body.tests === "string") {
        sync.confirm(body.same, tell);
        // Once when the page opens; again at each `online` (the architect's Q2).
        void sync.sendQueued(tell);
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
    sync.setGone(false);
    setHydrated(true);
    const store = (storage.current = device.deviceStorage());
    if (!store) keepsNothing();
    else setRestored(device.readConsole(store, keys.console) ?? undefined);
    const server = { code: props.code, version: props.version };
    const opening = device.reconcile(store && device.readDraft(store, keys.draft), server);
    // Never over text typed before the page could hear it (plan 4.3, L2a).
    if (editor.current?.value === props.code) {
      sync.open(opening);
      setConflict(opening.conflict);
      if (opening.passed) pass();
      if (opening.queued && store) {
        setQueued(true);
        setDoneHere(true);
      }
      setCode(opening.code);
      caret.current = { at: opening.cursor, text: opening.code };
      if (opening.save) void sync.save(-1, opening.code, tell);
    }
    // The first render's `tell` serves the listeners: what it calls does not change.
    const hide = () => document.hidden && sync.hide(tell);
    const cleared = (event: StorageEvent) => {
      if (event.key === device.CLEARED) sync.stop(tell);
      else if (event.key === keys.draft && event.newValue === null) void sync.heard(tell);
    };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("storage", cleared);
    // Offline, the pause line gives way to the offline line, and does not come back; online,
    // the queued pass and any unsaved text are sent (the designer's C1).
    const connection = () => {
      setOnline(navigator.onLine);
      setPauseLine(null);
      if (navigator.onLine) void sync.online(tell);
    };
    setOnline(navigator.onLine);
    setCopy(store ? "kept" : "none");
    window.addEventListener("online", connection);
    window.addEventListener("offline", connection);
    // Python is fetched when the page is idle, or, to spare a metered connection, at the
    // first focus in the editor (section 4.2).
    const saveData = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
    const idle = window.requestIdleCallback ?? ((then: () => void) => setTimeout(then, 1));
    if (!saveData) idle(() => sync.gone || ensure());
    void loadTests();
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("storage", cleared);
      window.removeEventListener("online", connection);
      window.removeEventListener("offline", connection);
      setCopy(null);
      sync.leave(tell);
      runner.current?.dispose();
      runner.current = null;
    };
    // Once per lesson page: the runner and the tests are this lesson's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The line is shown where it is seen, also after a Run, below the bar otherwise (qa on #171).
  useEffect(() => {
    if (halted) stoppedLine.current?.scrollIntoView({ block: "nearest" });
  }, [halted]);

  // Each Run's console is kept on this device, as the draft's rules allow: never sent (L3b-2b-1).
  useEffect(() => {
    const halt = sync.now.halted;
    if (runCount > 0 && storage.current && (!halt || halt === "signed_out"))
      device.keepConsole(storage.current, keys.console, { lines, shown });
    // Only when a Run has ended: its lines and output are final then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runCount]);

  // The caret of a restored draft, once the editor shows its text; not over the learner's own,
  // placed in the editor before the page hydrated (issue #180; the editor puts it back).
  const caret = useRef<{ at: number; text: string }>(null);
  useEffect(() => {
    if (caret.current?.text !== code) return;
    const box = editor.current;
    if (box && document.activeElement !== box)
      box.setSelectionRange(caret.current.at, caret.current.at);
    caret.current = null;
  }, [code]);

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

  // Only a press of Run starts a run (section 4.3). Run is free again as soon as the
  // browser has the verdict; the report to the server follows on its own.
  async function run() {
    let saved: Promise<void> | undefined;
    const started = await sync.start(
      async (id) => {
        setWaiting(true);
        setLines([]);
        setShown(undefined);
        setNotes([]);
        setDone(undefined);
        setPauseLine(null);
        setRestored(undefined);
        setUsed(null);
        setDoneHere(false);
        saved = sync.save(id, code, tell);
        return runOnce();
      },
      (id) => {
        setWaiting(false);
        setRunCount(id);
      },
    );
    if (started?.value && !sync.gone) await sync.report(started.value, started.id, tell);
    await saved;
    sync.refresh(tell); // one refresh for the save and the report (issue #157)
  }

  async function runOnce() {
    const found = tests.current ?? (await loadTests());
    if (typeof found === "string") return void setLines([{ text: found, code: false, bad: true }]);
    if (sync.gone) return;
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

  // Section titles of the lesson panes (tokens.md 2.2), as on the rest of the page.
  const heading = "text-foreground text-base font-bold";
  const loading = waiting && phase === "loading" && !warm;
  // The starting code and its undo change the text as typing does, then Run has the focus.
  const replace = (text: string, undo: Used | null) => {
    setCode(text);
    sync.edit(text, tell);
    setUsed(undo);
    // Without Run (an unsupported browser), the editor whose text just changed.
    (runButton.current ?? editor.current)?.focus();
  };

  return (
    <div
      className="bg-muted -mx-4 flex min-w-0 flex-col gap-3 px-4 py-6 lg:mx-0 lg:rounded-lg"
      data-testid="workspace"
    >
      <h2 id="code-title" className={heading}>
        {t("code")}
      </h2>
      {changed && (
        <LessonChangedNote
          note={changed.note}
          starter={changed.starter}
          used={used}
          onUse={() =>
            replace(changed.starter.code, { undo: code === changed.starter.code ? null : code })
          }
          onUndo={(text) => replace(text, null)}
        />
      )}
      <CodeEditor
        ref={editor}
        value={code}
        onChange={(next) => {
          setCode(next);
          setUsed(null);
          sync.edit(next, tell);
        }}
        onFocus={() => void ensure()}
        // Esc leaves the editor for Run, the next control (section 4.3); without Run, it only leaves.
        onEscape={() =>
          runButton.current
            ? runButton.current.focus()
            : (document.activeElement as HTMLElement).blur()
        }
        labelledBy="code-title"
        describedBy="code-keys"
        lang={props.lang}
      />
      {/* Read out as the editor's description; not shown where there is no keyboard. */}
      <p
        id="code-keys"
        className="text-subtle-foreground text-sm [@media(hover:none)_and_(pointer:coarse)]:sr-only"
      >
        {/* Read raw and split at its tags, not through the ICU parser (src/lib/tag-parts.ts). */}
        {tagParts(String(t.raw("editorKeys")), "kbd").map(({ text, tagged }, i) =>
          tagged ? (
            <kbd
              key={i}
              className="border-border-strong bg-background rounded-[4px] border px-[5px] py-px"
            >
              {text}
            </kbd>
          ) : (
            text
          ),
        )}
      </p>
      {/* An unsupported browser gets a notice and no Run (decision 0013 item 6). */}
      {withdrawn ? (
        <p role="alert" className="border-danger bg-danger-soft text-danger rounded-lg border p-3">
          {refusal("no_fetch_metadata")}
        </p>
      ) : (
        <Button
          ref={runButton}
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
      {/* Newer code from another tab or device, and a device that keeps no copy (plan 4.4). */}
      <div aria-live="polite" className="flex flex-col gap-3 text-sm">
        {conflict && !halted && (
          <div
            role="group"
            aria-labelledby="conflict-line"
            className="flex flex-wrap items-center gap-3"
          >
            <p id="conflict-line">{t("conflict")}</p>
            {([false, true] as const).map((keep) => (
              <Button
                key={String(keep)}
                variant="outline"
                className="h-11 px-4"
                onClick={() => {
                  sync.resolve(keep, tell);
                  // Either answer decides which code stands: the starting code's line and its
                  // undo end, so that no undo puts back older text over it (M1 and qa on #178).
                  setUsed(null);
                  setCode(sync.now.text);
                  (runButton.current ?? editor.current)?.focus();
                }}
              >
                {t(keep ? "keepMine" : "useIt")}
              </Button>
            ))}
          </div>
        )}
        {/* The pause line's slot: offline, the offline line takes it (designer, L3b-2b-2). */}
        {!online && !halted ? (
          <p className="text-danger text-sm">
            {t(offlineLine({ storageOff, conflict: conflict !== null }))}
          </p>
        ) : (
          pauseLine && <p className="text-danger text-sm">{pauseLine}</p>
        )}
        {storageOff && <p className="text-subtle-foreground">{t("storageOff")}</p>}
        {/* One line for why the page stopped; other_user's replaces another (L3b-2a). */}
        {halted && (
          <p
            ref={stoppedLine}
            // Clear of the lesson's bar, with its offline line, when scrolled to (designer, 6).
            className="border-danger bg-danger-soft text-danger scroll-mb-40 rounded-lg border p-3"
          >
            {halted === "other_user"
              ? refusal("other_user")
              : t(
                  {
                    stopped: "stopped",
                    changed: "accountChanged",
                    signed_out: queued ? "signedOutQueued" : "signedOut",
                  }[halted],
                )}
          </p>
        )}
      </div>
      <noscript>
        <p className="text-sm">{t("noscript")}</p>
      </noscript>
      <h2 id="console-title" className={heading}>
        {t("console.title")}
      </h2>
      <LessonConsole
        restored={restored}
        runs={runCount}
        shown={shown}
        lines={lines}
        waiting={waiting}
        loading={loading}
        seconds={seconds}
      />
      {/* Refusals and the done card: one polite region, there from the start. */}
      <div aria-live="polite" className="flex flex-col gap-3" data-notes>
        {/* A pass queued here: its card, then in place the done card once it is recorded. */}
        {(done !== undefined || (doneHere && queued)) && (
          <p className="border-success bg-success-soft text-success rounded-lg border p-3 font-semibold">
            {done !== undefined
              ? t("done", { n, done, total: props.total })
              : t("doneOffline", { n })}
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
