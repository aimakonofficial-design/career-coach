import type { Draft, Newer, Opening, QueuedPass } from "./drafts";
import type { Outcome } from "./outcome";
import { runReport } from "./report";

/** How long a save or a report may take: then it is aborted, and the learner told. */
export const WAIT_MS = 8_000;
/** A save goes out this long after the last change (plan section 4.4). */
export const SAVE_AFTER_MS = 3_000;
/** The most texts remembered as sent without an answer (issue #166). */
export const MINE = 20;
/** A POST's answer, or why none came. */
export type Sent = { ok: boolean; body: { [key: string]: unknown } } | "unreached" | "unanswered";
/** What the page tells and does for its saves and reports. */
export type Tell = {
  lesson: (
    key:
      | "unreached"
      | "unanswered"
      | "codeUnreached"
      | "codeUnsaved"
      | "pauseUnreached"
      | "pauseUnanswered",
  ) => string;
  /** A refusal's sentence; "failed"'s for a code it does not know. */
  refusal: (code: unknown) => string;
  /** A note under the latest Run. */
  note: (text: string) => void;
  /** The server recorded a pass; `latest` when it was the latest Run's. */
  completed: (latest: boolean) => void;
  /**
   * The server confirmed a save or recorded a pass: pages cached before it are out of date.
   * `refresh`: the page on screen is this one, so it is fetched again; after the page has gone,
   * the navigation fetches the page opened, and a refresh would fetch it twice (L3b-2b-1).
   */
  stored: (refresh: boolean) => void;
  /** What this device keeps of the lesson, the newer code waiting for a choice, or `halted`. */
  changed: () => void;
  /** Once, at the first answer that shows the session is this page's user (security SF5). */
  ours: () => void;
  /** The line for a save after a pause that failed, or null once a save is accepted. */
  pause: (text: string | null) => void;
  /**
   * A pass whose report got no answer is queued in the lesson's draft (the architect's Q2);
   * `latest` when it was the latest Run's. False where the device keeps nothing: the learner
   * is then told the result was not saved, as before.
   */
  queued: (latest: boolean) => boolean;
};
/**
 * Why the page stopped saving: the device was cleared by a sign-out in another tab; the server
 * said the session is gone (401) or another user's (`other_user`); or another page removed
 * this page's draft with no clearing announced, while no save could follow (`changed`).
 */
export type Halt = "stopped" | "signed_out" | "other_user" | "changed";
const RANK: Record<Halt, number> = { signed_out: 1, changed: 2, stopped: 3, other_user: 4 };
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
  /** The page's user tag, sent with every write (issue #166). */
  user?: string,
) {
  /** The saves, one after another, so each is made from the version the last one gave. */
  let saving = Promise.resolve();
  /** The code of saves sent since the last one confirmed: maybe stored. */
  let unconfirmed: string[] = [];
  let busy = false;
  let latest = 0;
  let gone = false;
  // L3 (plan 4.4): the learner's text, the server's at `version` when known, newer code that
  // holds every save until the learner chooses, what was stored, the device cleared.
  let typed = code;
  let confirmed: string | null = code;
  let conflict: Newer | null = null;
  let passed = false;
  /** A pass not yet recorded, and its send while on its way (one at a time). */
  let queued: QueuedPass | null = null;
  let queueing: Promise<void> | undefined;
  /** The Run whose card the queued pass is (0: the page's opening), for the done card. */
  let queuedBy = 0;
  /** The newest `online` event's sequence: an older one's retry does not fire. */
  let onlineEvents = 0;
  let stored = false;
  let storedHere = false;
  /** Set once a page stops: nothing is sent after it (L3b-2a). */
  let halted: Halt | null = null;
  let ours = false;
  /** Another page removed this page's draft and it was written back (security SF7). */
  let rewritten = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // After a 401 the draft is still kept: signing in again and reloading brings it back.
  const changed = (tell: Tell) => {
    if (!gone && (halted === null || halted === "signed_out")) tell.changed();
  };
  /**
   * A later reason replaces an earlier one only when it says more: `stopped` (the device was
   * cleared; the draft goes) over `signed_out`, `other_user` over both. One line at a time.
   */
  const halt = (why: Halt, tell: Tell) => {
    if (halted !== null && RANK[why] <= RANK[halted]) return;
    halted = why;
    // Only a sign-out keeps the draft, and its queue with it (reviewer M1 on #181).
    if (why !== "signed_out") queued = null;
    clearTimeout(timer);
    if (!gone) tell.changed();
  };
  const confirmUser = (tell: Tell) => {
    if (ours) return;
    ours = true;
    tell.ours();
  };
  /** True when the answer stopped the page. */
  const refusedAs = (answer: Sent, tell: Tell) => {
    if (typeof answer === "string") return false;
    if (answer.ok) confirmUser(tell);
    const why = answer.body.error;
    // A written-back draft and then a 401: a sign-out removed it, its clearing unheard.
    if (why === "signed_out") halt(rewritten ? "stopped" : why, tell);
    if (why === "other_user") halt(why, tell);
    return why === "other_user" || why === "signed_out";
  };
  const kept = (tell: Tell) => {
    stored = storedHere = true;
    if (gone) tell.stored(false);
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
    get now() {
      return { text: typed, conflict, halted, queued: queued !== null };
    },
    /** The page opens with its render and this device's draft (`reconcile`). */
    open(opening: Opening) {
      ({ version, code: typed, confirmed, mine: unconfirmed, conflict, passed } = opening);
      queued = opening.queued ?? null;
      queuedBy = latest;
    },
    draft(cursor: number): Draft {
      const dirty = typed !== confirmed;
      const draft = { code: typed, baseVersion: version, dirty, cursor, mine: unconfirmed, passed };
      return queued ? { ...draft, queued } : draft;
    },
    /** A change is saved `SAVE_AFTER_MS` after the last one; on hiding, at once (`keepalive`). */
    edit(next: string, tell: Tell) {
      typed = next;
      changed(tell);
      clearTimeout(timer);
      timer = undefined;
      if (typed !== confirmed && !conflict && !halted)
        timer = setTimeout(() => void sync.save(-1, typed, tell), SAVE_AFTER_MS);
    },
    hide(tell: Tell) {
      if (typed !== confirmed) void sync.save(-1, typed, tell, true);
    },
    /** "Use it" takes the newer code; "Keep mine" saves the learner's over it. */
    resolve(keep: boolean, tell: Tell) {
      // A stopped page offers no choice: it can save neither (architect's ruling D5).
      if (!conflict || halted) return;
      ({ version, code: confirmed } = conflict);
      if (!keep) typed = confirmed;
      conflict = null;
      unconfirmed = [];
      changed(tell);
      if (typed !== confirmed) void sync.save(-1, typed, tell);
    },
    /**
     * Sends the queued pass, if any, with the page's user tag (the architect's Q2): when the
     * page opens and at each `online`, never on a timer, one send at a time. No answer, a rate
     * limit or a failure: it stays. A 401: it stays, and the page stops as signed out. Another
     * user's session: the page stops and its draft, with the queue, goes. The lesson or its
     * exercise gone: it is dropped, with the refusal's sentence.
     */
    sendQueued(tell: Tell): Promise<void> {
      if (queueing) return queueing;
      const sent = queued;
      if (!sent || halted || gone) return Promise.resolve();
      queueing = (async () => {
        const answer = await sync.send("run", sent);
        if (refusedAs(answer, tell) || typeof answer === "string") return;
        const error = answer.body.error;
        if (answer.ok || error === "not_found" || error === "invalid") queued = null;
        if (answer.ok && answer.body.status === "completed") passed = true;
        // Answered after the page has gone, the device takes it too (reviewer on #181).
        if (gone && halted === null) tell.changed();
        else changed(tell);
        if (answer.ok) kept(tell);
        if (gone) return;
        if (passed) tell.completed(queuedBy === latest);
        else if (!answer.ok && queued === null) tell.note(tell.refusal(error));
      })().finally(() => (queueing = undefined));
      return queueing;
    },
    /**
     * Back online: the queued pass, and the text typed since the last confirmed save. The
     * browser can say so before requests get through: while either is still pending, at most
     * two more attempts, 2 and then 4 s after the previous one answered, unless the browser is
     * offline again, the page stopped or went, or a newer `online` came (second addendum).
     */
    async online(tell: Tell) {
      const event = ++onlineEvents;
      const pending = () => queued !== null || (typed !== confirmed && !conflict);
      const over = () =>
        event !== onlineEvents ||
        halted ||
        gone ||
        !pending() ||
        globalThis.navigator?.onLine === false;
      for (const wait of [0, 2_000, 4_000]) {
        if (over()) return;
        if (wait) await new Promise((later) => setTimeout(later, wait));
        if (over()) return;
        const queue = sync.sendQueued(tell);
        if (typed !== confirmed && !conflict && !halted) await sync.save(-1, typed, tell);
        await queue;
      }
    },
    /** One refresh after a Run's save and report, when either was stored (issue #157). */
    refresh(tell: Tell) {
      if (stored && !gone) tell.stored(true);
      stored = false;
    },
    /** The page goes: a save waiting goes now; the store is marked again (issue #157, case B). */
    leave(tell: Tell) {
      if (timer !== undefined) void sync.save(-1, typed, tell);
      gone = true;
      if (storedHere) tell.stored(false);
    },
    /**
     * The tests route's `same` (L3b-2b-1): true, the session is this page's user's; false,
     * another user's, so the page stops at once. Anything else (an older server, no answer)
     * says nothing either way.
     */
    confirm(same: unknown, tell: Tell) {
      if (same === true) confirmUser(tell);
      if (same === false) halt("other_user", tell);
    },
    /** This device was cleared (sign-out in another tab): nothing more is kept or sent. */
    stop(tell: Tell) {
      halt("stopped", tell);
    },
    /**
     * Another page removed this page's draft (security SF5 on #171): unsaved text is written
     * back only when a save follows at once, so the server says whose session it is. After
     * other_user, or a 401, the page stops and removes its draft itself.
     */
    heard(tell: Tell) {
      if (halted && halted !== "signed_out") return saving;
      // No save can follow (signed out, or a newer code waiting for a choice): the page
      // writes nothing back and stops keeping its draft (security SF8).
      if (halted || conflict) halt("changed", tell);
      if (halted || typed === confirmed) return saving;
      rewritten = true;
      changed(tell);
      return sync.save(-1, typed, tell);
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
    async send(route: "code" | "run", payload: object, keepalive = false): Promise<Sent> {
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), WAIT_MS);
      try {
        const response = await request(`${base}/${route}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(user === undefined ? payload : { ...payload, user }),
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
     * Saves the code for the Run `id`, after any save still on its way, from the version the
     * server last confirmed (plan section 4.4). One that gets no answer is told; the code
     * stays in the editor and the next Run saves it. Such a save may still have been stored,
     * raising the version: a 409 that returns the code of one of them is this page's own
     * save, so its version is taken and the save is sent once more. Any other 409 (another
     * tab or device saved) holds every save until the learner chooses (L3's conflict line).
     */
    save(id: number, text: string, tell: Tell, keepalive = false) {
      clearTimeout(timer);
      timer = undefined;
      saving = saving.then(async () => {
        if (conflict || halted) return;
        // Each text kept once from when it is sent: the server may store any of them (L3).
        // At most the last MINE texts: a long time offline must not fill the device.
        if (!unconfirmed.includes(text)) unconfirmed = [...unconfirmed, text].slice(-MINE);
        changed(tell);
        let answer = await sync.send("code", { code: text, baseVersion: version }, keepalive);
        // Ours: a text sent from here, or the server's at our version (qa M1 on #165).
        if (
          typeof answer !== "string" &&
          answer.body.error === "conflict" &&
          typeof answer.body.version === "number" &&
          typeof answer.body.code === "string" &&
          (unconfirmed.includes(answer.body.code) || answer.body.code === confirmed)
        ) {
          version = answer.body.version;
          unconfirmed = [text];
          // Another page of this lesson saved this very text: it is stored, not sent again.
          if (answer.body.code === text) answer = { ok: true, body: { version } };
          else answer = await sync.send("code", { code: text, baseVersion: version }, keepalive);
        }
        if (typeof answer !== "string" && answer.ok) kept(tell);
        if (typeof answer !== "string") conflict = newerOf(answer);
        if (refusedAs(answer, tell) || gone) return;
        if (typeof answer === "string") {
          // Offline, a Run's save is as one after a pause: the offline line stands in for
          // its line, and the save at `online` follows (designer, L3b-2b-2).
          if (id === -1 || globalThis.navigator?.onLine === false)
            return tell.pause(
              tell.lesson(answer === "unreached" ? "pauseUnreached" : "pauseUnanswered"),
            );
          return sync.note(
            id,
            tell.lesson(answer === "unreached" ? "codeUnreached" : "codeUnsaved"),
            tell,
          );
        }
        if (answer.ok && typeof answer.body.version === "number") {
          version = answer.body.version;
          confirmed = text;
          unconfirmed = [];
          // The session was this page's user's: a later 401 is no sign-out elsewhere.
          rewritten = false;
          changed(tell);
          tell.pause(null);
        } else if (conflict) changed(tell);
        else if (id === -1) tell.pause(tell.refusal(answer.body.error));
        else sync.note(id, tell.refusal(answer.body.error), tell);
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
      // A stopped page sends nothing: after a sign-out elsewhere, the same account signed in
      // again would record a pass without its code (L3b-2a; its line says why at once).
      if (!sent || halted) return;
      // A queued pass goes first (the architect's Q2): `last_run` stays the newest.
      if (queued || queueing) await sync.sendQueued(tell);
      if (halted) return;
      const answer = await sync.send("run", sent);
      if (refusedAs(answer, tell)) return;
      // Queued only while the browser says it is offline, and only where the device keeps it:
      // online, the note says it was not saved and the next Run sends its own (the architect).
      if (sent.passed && typeof answer === "string" && globalThis.navigator?.onLine === false) {
        queued = { passed: true, total: sent.total ?? 0, failedCheck: null };
        queuedBy = id;
        // After the page has gone, the device takes it, unless the page stopped (security).
        if (gone) return void (halted === null && tell.changed());
        if (tell.queued(id === latest)) return void changed(tell);
        queued = null;
      }
      const recorded =
        typeof answer !== "string" && answer.ok && answer.body.status === "completed";
      // Kept on the device too: Back can show a page rendered before the pass (issue #157).
      if (sent.passed && recorded) {
        passed = true;
        queued = null;
        // Also after the page has gone, so that Back shows the pass (reviewer M1 on #174).
        if (gone && halted === null) tell.changed();
        else changed(tell);
        kept(tell);
      }
      if (gone) return;
      // Offline, a fail is never queued and the offline line says why it was not sent.
      if (typeof answer === "string" && !sent.passed && globalThis.navigator?.onLine === false)
        return;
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
