import type { Draft, Newer, Opening } from "./drafts";
import type { Outcome } from "./outcome";
import { runReport } from "./report";

/** How long a save or a report may take: then it is aborted, and the learner told. */
export const WAIT_MS = 8_000;
/** A save goes out this long after the last change (plan section 4.4). */
export const SAVE_AFTER_MS = 3_000;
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
  /** Pages cached before now are out of date: the server stored a save or a pass since. */
  stored: () => void;
  /** What this device keeps of the lesson, or the newer code waiting for a choice, changed. */
  changed: () => void;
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
  code = "",
) {
  /** The saves, one after another, so each is made from the version the last one gave. */
  let saving = Promise.resolve();
  /** The code of saves that got no answer since the last one confirmed: maybe stored. */
  let unconfirmed: string[] = [];
  let busy = false;
  let latest = 0;
  let gone = false;
  /** The learner's text; the text the server holds at `version`, when known (plan 4.4). */
  let text = code;
  let confirmed: string | null = code;
  /** Newer code saved elsewhere: saves wait until the learner chooses (the conflict line). */
  let conflict: Newer | null = null;
  let passed = false;
  /** Stored since the last refresh, and at all on this page; storage cleared under the page. */
  let stored = false;
  let storedHere = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const changed = (tell: Tell) => {
    if (!gone && !stopped) tell.changed();
  };
  const kept = (tell: Tell) => {
    stored = storedHere = true;
    if (gone) tell.stored();
  };
  const wait = () => {
    clearTimeout(timer);
    timer = undefined;
  };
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
    get conflict() {
      return conflict;
    },
    get text() {
      return text;
    },
    get stopped() {
      return stopped;
    },
    /** The page opens with its render and this device's draft (`reconcile`). */
    open(opening: Opening) {
      ({ version, code: text, confirmed, mine: unconfirmed, conflict, passed } = opening);
    },
    /** What this device keeps of the lesson. */
    draft(cursor: number): Draft {
      const dirty = text !== confirmed;
      return { code: text, baseVersion: version, dirty, cursor, mine: unconfirmed, passed };
    },
    /** The learner changed the text: it is saved `SAVE_AFTER_MS` after the last change. */
    edit(next: string, tell: Tell) {
      text = next;
      changed(tell);
      wait();
      if (text !== confirmed && !conflict && !stopped)
        timer = setTimeout(() => void sync.save(-1, text, tell), SAVE_AFTER_MS);
    },
    /** The page is hidden (and may be closed): unsaved text is saved now, with `keepalive`. */
    hide(tell: Tell) {
      wait();
      if (text !== confirmed) void sync.save(-1, text, tell, true);
    },
    /** "Use it" takes the newer code; "Keep mine" saves the learner's over it. */
    resolve(keep: boolean, tell: Tell) {
      if (!conflict) return;
      ({ version, code: confirmed } = conflict);
      if (!keep) text = confirmed;
      conflict = null;
      unconfirmed = [];
      changed(tell);
      if (text !== confirmed) void sync.save(-1, text, tell);
    },
    /** One refresh after a Run's save and report, when either was stored (issue #157). */
    refresh(tell: Tell) {
      if (stored && !gone) tell.stored();
      stored = false;
    },
    /**
     * The page goes: a save still waiting is sent now, and when anything was stored on this
     * page the cache is dropped again, since a navigation discards a refresh on its way.
     */
    leave(tell: Tell) {
      const flush = timer !== undefined;
      wait();
      if (flush && !unconfirmed.includes(text)) unconfirmed = [...unconfirmed, text];
      if (flush) changed(tell);
      gone = true;
      if (flush) void sync.save(-1, text, tell);
      if (storedHere) tell.stored();
    },
    /** This device's storage was cleared (sign-out in another tab): nothing more is saved. */
    stop() {
      stopped = true;
      wait();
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
    async send(route: "code" | "run", payload: unknown, keepalive = false): Promise<Sent> {
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), WAIT_MS);
      try {
        const response = await request(`${base}/${route}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: stop.signal,
          keepalive,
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
     * Saves the code for the Run `id` (or -1: a save after a pause, on leaving or on hiding,
     * which tells nothing), after any save still on its way, from the version the server
     * last confirmed (plan section 4.4). One that gets no answer is told; the code stays in
     * the editor and on the device. A save may be stored without an answer, raising the
     * version: a 409 that returns the code of one sent since the last confirmed save is this
     * page's own, so its version is taken and the save sent once more. Any other 409 (another
     * tab or device saved) holds every save until the learner chooses (the conflict line).
     */
    save(id: number, code: string, tell: Tell, keepalive = false) {
      wait();
      saving = saving.then(async () => {
        if (conflict || stopped) return;
        // Each text once, and none dropped: the server may store any of them.
        if (!unconfirmed.includes(code)) unconfirmed = [...unconfirmed, code];
        changed(tell);
        const body = () => ({ code, baseVersion: version });
        let answer = await sync.send("code", body(), keepalive);
        const own = newerOf(answer);
        if (own && unconfirmed.includes(own.code)) {
          version = own.version;
          unconfirmed = [code];
          answer = await sync.send("code", body(), keepalive);
        }
        if (typeof answer === "string") {
          if (!gone)
            sync.note(id, tell.lesson(answer === "unreached" ? "codeUnreached" : "codeUnsaved"), tell);
          return;
        }
        if (answer.ok && typeof answer.body.version === "number") {
          version = answer.body.version;
          confirmed = code;
          unconfirmed = [];
          kept(tell);
          return changed(tell);
        }
        conflict = newerOf(answer);
        if (conflict) return changed(tell);
        if (!gone) sync.note(id, tell.refusal(answer.body.error), tell);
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
      if (sent.passed && recorded) {
        passed = true;
        changed(tell);
        kept(tell);
      }
      if (gone) return;
      if (typeof answer === "string") return sync.note(id, tell.lesson(answer), tell);
      if (!answer.ok) return sync.note(id, tell.refusal(answer.body.error), tell);
      if (sent.passed && answer.body.status === "completed") tell.completed(id === latest);
    },
  };
  return sync;
}

/** The newer code and version a 409 returned, if it returned both. */
function newerOf(answer: Sent): Newer | null {
  if (typeof answer === "string" || answer.body.error !== "conflict") return null;
  const { code, version } = answer.body;
  return typeof code === "string" && typeof version === "number" ? { code, version } : null;
}

export type LessonSync = ReturnType<typeof createLessonSync>;
