import type { Outcome } from "./outcome";
import { runReport } from "./report";

/** How long a save or a report may take: then it is aborted, and the learner told. */
export const WAIT_MS = 8_000;
/** A POST's answer, or why none came. */
export type Sent = { ok: boolean; body: { [key: string]: unknown } } | "unreached" | "unanswered";
/** What the page tells and does for its saves and reports. */
export type Tell = {
  lesson: (key: "unreached" | "unanswered" | "codeUnreached" | "codeUnsaved") => string;
  /** A refusal's sentence; "failed"'s for a code it does not know. */
  refusal: (code: unknown) => string;
  /** A note under the latest Run. */
  note: (text: string) => void;
  /** The server recorded a pass; `latest` when it was the latest Run's. */
  completed: (latest: boolean) => void;
  /** The server confirmed a save or recorded a pass: pages cached before it are out of date. */
  stored: () => void;
};
type Request = (url: string, init: RequestInit) => Promise<Response>;

/**
 * A lesson page's Runs, saves and reports (plan phase 2, sections 4.4, 4.5 and 7.1): which
 * Run is the latest, one Run at a time, and what the server is sent, apart from the page.
 */
export function createLessonSync(
  base: string,
  version: number,
  request: Request = (url, init) => fetch(url, init),
) {
  /** The saves, one after another, so each is made from the version the last one gave. */
  let saving = Promise.resolve();
  /** The code of saves that got no answer since the last one confirmed: maybe stored. */
  let unconfirmed: string[] = [];
  let busy = false;
  let latest = 0;
  let gone = false;
  const sync = {
    /** The number of the latest Run. */
    get latest() {
      return latest;
    },
    /** The page has gone: nothing is started or shown after that. */
    get gone() {
      return gone;
    },
    setGone(value: boolean) {
      gone = value;
    },

    /** A note for the Run `id`, shown only while it is the latest. */
    note(id: number, text: string, tell: Tell) {
      if (id === latest) tell.note(text);
    },

    /**
     * Only a press of Run starts a run (section 4.3), one at a time: `work` gets the Run's
     * number, and `settle` follows it whatever happened, freeing Run. Undefined when a Run
     * was still going.
     */
    async start<T>(work: (id: number) => Promise<T>, settle: (id: number) => void) {
      if (busy) return;
      busy = true;
      const id = ++latest;
      try {
        return { id, value: await work(id) };
      } finally {
        busy = false;
        settle(id);
      }
    },

    /**
     * POSTs JSON to one of the lesson's routes, aborted after `WAIT_MS` (the architect's
     * ruling of 2026-12-02), also while its body is read: the answer, or why none came.
     * Never resent.
     */
    async send(route: "code" | "run", payload: unknown): Promise<Sent> {
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), WAIT_MS);
      try {
        const response = await request(`${base}/${route}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: stop.signal,
        });
        const body = (await response.json().catch((error: unknown) => {
          if (stop.signal.aborted) throw error;
          return {};
        })) as { [key: string]: unknown };
        return { ok: response.ok, body };
      } catch {
        return stop.signal.aborted ? "unanswered" : "unreached";
      } finally {
        clearTimeout(timer);
      }
    },

    /**
     * Saves the code for the Run `id`, after any save still on its way, from the version the
     * server last confirmed (plan section 4.4). One that gets no answer is told; the code
     * stays in the editor and the next Run saves it. Such a save may still have been stored,
     * raising the version: a 409 that returns the code of one of them is this page's own
     * save, so its version is taken and the save is sent once more. Any other 409 (another
     * tab or device saved) shows its sentence and is not resolved here: the conflict line is
     * L3's.
     */
    save(id: number, text: string, tell: Tell) {
      saving = saving.then(async () => {
        let answer = await sync.send("code", { code: text, baseVersion: version });
        if (
          typeof answer !== "string" &&
          answer.body.error === "conflict" &&
          typeof answer.body.version === "number" &&
          typeof answer.body.code === "string" &&
          unconfirmed.includes(answer.body.code)
        ) {
          version = answer.body.version;
          unconfirmed = [];
          answer = await sync.send("code", { code: text, baseVersion: version });
        }
        if (typeof answer !== "string" && answer.ok) tell.stored();
        if (gone) return;
        if (typeof answer === "string") {
          // Each text kept once, and none dropped: every unanswered save went out from the
          // same version, so the one the server stored can be any of them, the oldest included.
          if (!unconfirmed.includes(text)) unconfirmed = [...unconfirmed, text];
          return sync.note(
            id,
            tell.lesson(answer === "unreached" ? "codeUnreached" : "codeUnsaved"),
            tell,
          );
        }
        if (answer.ok && typeof answer.body.version === "number") {
          version = answer.body.version;
          unconfirmed = [];
        } else sync.note(id, tell.refusal(answer.body.error), tell);
      });
      return saving;
    },

    /**
     * What the browser saw, for the learner's own record: not proof (section 4.5). Sent once,
     * after the verdict is shown and Run is free again, to the run route; the next Run sends
     * its own. Only Next and the done card wait for the server. A recorded pass fills Next
     * whatever has run since; notes and the done card belong to the latest Run. A report
     * still on its way when the page goes is lost (L3's queued pass covers it).
     */
    async report(outcome: Outcome, id: number, tell: Tell) {
      const sent = runReport(outcome);
      if (!sent) return;
      const answer = await sync.send("run", sent);
      const recorded =
        typeof answer !== "string" && answer.ok && answer.body.status === "completed";
      if (sent.passed && recorded) tell.stored();
      if (gone) return;
      if (typeof answer === "string") return sync.note(id, tell.lesson(answer), tell);
      if (!answer.ok) return sync.note(id, tell.refusal(answer.body.error), tell);
      if (sent.passed && answer.body.status === "completed") tell.completed(id === latest);
    },
  };
  return sync;
}

export type LessonSync = ReturnType<typeof createLessonSync>;
