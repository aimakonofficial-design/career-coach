/**
 * What this device keeps of a lesson (plan phase 2, section 4.4), per user, course and lesson:
 * the code, the version it is based on, whether the server lacks it, the caret, the texts sent
 * since the last confirmed save (the server may hold any of them), and a recorded pass.
 */
import { CONSOLE_KEYS, type ConsoleLine } from "./console-lines";
import type { LiveOutput } from "./stream";

export type Draft = {
  code: string;
  baseVersion: number;
  dirty: boolean;
  cursor: number;
  mine: string[];
  passed: boolean;
  /** A pass whose report could not be sent, sent by this lesson's page (the architect's Q2). */
  queued?: QueuedPass;
};
/** A passing Run's report, as the run route takes it (plan 4.5). */
export type QueuedPass = { passed: true; total: number; failedCheck: null };
export type Newer = { code: string; version: number };
/** What a lesson opens with: `confirmed` is the server's text at `version`, when known. */
export type Opening = Omit<Draft, "baseVersion" | "dirty"> & {
  version: number;
  confirmed: string | null;
  conflict: Newer | null;
  save: boolean;
};

/** Every key this site keeps on a device starts so; sign-out removes them all. */
const PREFIX = "cc:";
/** Set at sign-out (30 days; Secure on https), for the sign-in page to clear the device. */
export const SIGNED_OUT = "cc-signed-out";
export const signedOutCookie = (origin = "") =>
  ({ path: "/", maxAge: 2_592_000, sameSite: "lax", secure: origin.startsWith("https:") }) as const;
/** Written and removed by a clearing, so that other tabs stop keeping drafts. */
export const CLEARED = `${PREFIX}cleared`;

export const deviceKeys = (user: string, courseId: string, n: number) => ({
  draft: `${PREFIX}draft:${user}:${courseId}:${n}`,
  console: `${PREFIX}console:${user}:${courseId}:${n}`,
});

/**
 * The opening rule (section 4.4): not dirty, the server's code; dirty and based on the
 * server's version (or the server holds this device's text), the draft, saved now; dirty and
 * older, the draft, with the newer code offered. A draft newer than the page means the page
 * is an older render (the router's cache, issue #157): the device's record stands.
 */
export function reconcile(draft: Draft | null, server: Newer): Opening {
  const empty = { baseVersion: server.version, dirty: false, cursor: 0, mine: [], passed: false };
  const { code, baseVersion: base, dirty, cursor, mine, passed } = draft ?? { ...server, ...empty };
  const { version, code: theirs } = server;
  const opening = { code, version, confirmed: theirs, mine: [], conflict: null, cursor, passed };
  // A queued pass goes with whatever code is opened: it is the lesson's, not the text's.
  if (draft?.queued) Object.assign(opening, { queued: draft.queued });
  if (base > version)
    return { ...opening, version: base, confirmed: dirty ? null : code, mine, save: dirty };
  if (!dirty) return { ...opening, code: theirs, save: false };
  if (base === version || code === theirs || mine.includes(theirs))
    return { ...opening, save: code !== theirs };
  return { ...opening, version: base, confirmed: null, conflict: server, save: false };
}

/** This device's storage, or null where it is switched off or refused. */
export function deviceStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Stores the value; false when the browser refused it (full, or switched off). */
export function write(storage: Storage, key: string, value: unknown): boolean {
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

type Data = Record<string, unknown>;
const is = (v: unknown): v is Data => typeof v === "object" && v !== null;
const whole = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0;

/** A stored value read back, or null when missing, unreadable or of the wrong shape. */
function read<T>(storage: Storage, key: string, valid: (v: Data) => boolean): T | null {
  try {
    const value: unknown = JSON.parse(storage.getItem(key) ?? "null");
    return is(value) && valid(value) ? (value as T) : null;
  } catch {
    return null;
  }
}

const queuedPass = (v: unknown): v is QueuedPass =>
  is(v) &&
  Object.keys(v).length === 3 &&
  v.passed === true &&
  Number.isSafeInteger(v.total) &&
  Number(v.total) >= 1 &&
  Number(v.total) <= 200 &&
  v.failedCheck === null;

/** A draft, with a queued pass of the wrong shape dropped and the text kept. */
export function readDraft(storage: Storage, key: string): Draft | null {
  const found = readFields(storage, key);
  if (found && "queued" in found && !queuedPass(found.queued)) delete found.queued;
  return found;
}

const readFields = (storage: Storage, key: string) =>
  read<Draft>(storage, key, (v) =>
    [
      typeof v.code === "string",
      whole(v.baseVersion),
      whole(v.cursor),
      typeof v.dirty === "boolean",
      typeof v.passed === "boolean",
    ]
      .concat(Array.isArray(v.mine) && v.mine.every((t) => typeof t === "string"))
      .every(Boolean),
  );

/** The last Run's console, kept on this device only and never sent (L3b-2b-1). */
export type KeptConsole = { lines: ConsoleLine[]; shown?: LiveOutput };
/** The most of each stream kept: the console's own limit is 64,000 characters. */
export const KEPT_CHARS = 8_000;
const KEPT_LINES = 40;
/** The most of one line's text: an expected or a got value, or an error message. */
export const KEPT_LINE_CHARS = 2_000;

const text = (v: unknown) => typeof v === "string";
const shownText = (v: unknown) => is(v) && text(v.text) && typeof v.cut === "boolean";
const consoleLine = (v: unknown) =>
  is(v) &&
  (("key" in v &&
    (CONSOLE_KEYS as readonly unknown[]).includes(v.key) &&
    ["ok", "bad", "dim", "plain"].includes(String(v.tone)) &&
    (v.values === undefined ||
      (is(v.values) && Object.values(v.values).every((n) => typeof n === "number")))) ||
    ("label" in v && ["expected", "got"].includes(String(v.label)) && text(v.text)) ||
    (!("key" in v) &&
      !("label" in v) &&
      text(v.text) &&
      typeof v.code === "boolean" &&
      (v.bad === undefined || typeof v.bad === "boolean")));

export const readConsole = (storage: Storage, key: string) =>
  read<KeptConsole>(
    storage,
    key,
    (v) =>
      Array.isArray(v.lines) &&
      v.lines.every(consoleLine) &&
      (v.shown === undefined ||
        (is(v.shown) && shownText(v.shown.stdout) && shownText(v.shown.stderr))),
  );

/**
 * Keeps the last Run's console, capped. Second to the draft: when the browser refuses it, the
 * output is dropped, never the draft. False when it was not kept.
 */
export function keepConsole(storage: Storage, key: string, kept: KeptConsole): boolean {
  const cap = ({ text, cut }: { text: string; cut: boolean }) => ({
    text: text.slice(0, KEPT_CHARS),
    cut: cut || text.length > KEPT_CHARS,
  });
  const shown = kept.shown && { stdout: cap(kept.shown.stdout), stderr: cap(kept.shown.stderr) };
  const lines = kept.lines
    .slice(0, KEPT_LINES)
    .map((line) =>
      "text" in line ? { ...line, text: line.text.slice(0, KEPT_LINE_CHARS) } : line,
    );
  if (write(storage, key, { lines, shown })) return true;
  storage.removeItem(key);
  return false;
}

const siteKeys = (storage: Storage) =>
  Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? "").filter((key) =>
    key.startsWith(PREFIX),
  );

/**
 * Removes what is kept for any other user (section 4.4), once the server has answered a page
 * as the session's own user (L3b-2a): never from a page that may be another user's render.
 */
export function removeOthers(storage: Storage, user: string) {
  for (const key of siteKeys(storage))
    if (key !== CLEARED && key.split(":")[2] !== user) storage.removeItem(key);
}

/**
 * After the page has gone, when it no longer hears the device: sets the pass, or a queued pass
 * (L3b-2b-2), on its draft only if a draft is still kept, and nothing else of it, since the
 * lesson opened again may have
 * written a newer one (reviewer and security on #174). A sign-out or another user's page may
 * have removed it meanwhile, and that stands ("removed"). False when the browser refuses.
 */
export function updateKept(
  storage: Storage,
  key: string,
  passed: boolean,
  queued?: QueuedPass,
): boolean | "removed" {
  const kept = readDraft(storage, key);
  if (!kept) return "removed";
  const { queued: before, ...rest } = kept;
  const done = kept.passed || passed;
  // A recorded pass ends any queue; otherwise a queue kept, or the one just made, stays.
  const queue = done ? undefined : (queued ?? before);
  return write(storage, key, { ...rest, passed: done, ...(queue ? { queued: queue } : {}) });
}

/** At sign-out: removes everything this site keeps on the device, in both storages. */
export function clearDevice() {
  // Told first: a tab must hear the clearing before its draft goes, or it would write the
  // draft back as one removed by another user's page (L3b-2a).
  const storage = deviceStorage();
  const told = storage !== null && write(storage, CLEARED, Date.now());
  for (const name of ["localStorage", "sessionStorage"] as const) {
    try {
      const each = window[name];
      for (const key of siteKeys(each)) if (key !== CLEARED) each.removeItem(key);
    } catch {
      // Switched off: nothing is kept there.
    }
  }
  if (told) storage.removeItem(CLEARED);
}
