import type { ConsoleLine } from "./console-lines";
import type { LiveOutput } from "./stream";

/**
 * What this device keeps of a lesson (plan phase 2, section 4.4), per user, course and lesson,
 * in `localStorage`: the code, the server's version it is based on, whether it has changed
 * since the server last confirmed it, and the caret. Never sent anywhere but the code route.
 */
export type Draft = {
  code: string;
  baseVersion: number;
  dirty: boolean;
  cursor: number;
  /** Texts sent since the last confirmed save: the server may hold any of them (plan 7.1). */
  mine: string[];
  /** The server recorded a pass of this lesson from this page. */
  passed: boolean;
};
/** The server's code and version. */
export type Newer = { code: string; version: number };
/** What a lesson page opens with, from its server render and this device's draft. */
export type Opening = {
  code: string;
  version: number;
  /** The text the server holds at `version`, when known. */
  confirmed: string | null;
  mine: string[];
  /** Newer code saved elsewhere, offered with "Use it" and "Keep mine". */
  conflict: Newer | null;
  /** The draft has changes the server lacks: save them now. */
  save: boolean;
  cursor: number | null;
  passed: boolean;
};
export type SavedConsole = { lines: ConsoleLine[]; shown?: LiveOutput };

/** Every key this site keeps on a device starts so, and sign-out removes every one. */
const PREFIX = "cc:";
/** The cookie the server sets at sign-out, for the sign-in page to clear the device. */
export const SIGNED_OUT = "cc-signed-out";
/** Written and removed at once by a clearing: other tabs hear it and stop keeping drafts. */
export const CLEARED = `${PREFIX}cleared`;

export const deviceKeys = (user: string, courseId: string, n: number) => ({
  draft: `${PREFIX}draft:${user}:${courseId}:${n}`,
  console: `${PREFIX}console:${user}:${courseId}:${n}`,
});

/**
 * The opening rule (section 4.4): not dirty, the server's code; dirty and based on the
 * server's version (or the server already holds this device's text), the draft, saved now;
 * dirty and older, the draft with the newer code offered. A draft based on a version newer
 * than the page's means the page is an older render (the router's cache, issue #157): the
 * device's record wins.
 */
export function reconcile(draft: Draft | null, server: Newer): Opening {
  const plain = { ...server, confirmed: server.code, mine: [], conflict: null, save: false };
  if (!draft) return { ...plain, cursor: null, passed: false };
  const { code, dirty, cursor, mine, passed } = draft;
  if (draft.baseVersion > server.version) {
    const confirmed = dirty ? null : code;
    return { code, version: draft.baseVersion, confirmed, mine, conflict: null, save: dirty, cursor, passed };
  }
  if (!dirty) return { ...plain, cursor: code === server.code ? cursor : null, passed };
  const ours =
    draft.baseVersion === server.version || code === server.code || mine.includes(server.code);
  if (ours) return { ...plain, code, save: code !== server.code, cursor, passed };
  return { ...plain, code, version: draft.baseVersion, confirmed: null, conflict: server, cursor, passed };
}

/** This device's storage, or null where it is switched off or refused (private modes). */
export function deviceStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** A stored value read back, or null when it is missing, unreadable or of the wrong shape. */
function read<T>(storage: Storage, key: string, valid: (value: unknown) => boolean): T | null {
  try {
    const value: unknown = JSON.parse(storage.getItem(key) ?? "null");
    return valid(value) ? (value as T) : null;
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

const whole = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
const strings = (value: unknown) =>
  Array.isArray(value) && value.every((item) => typeof item === "string");
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

export const readDraft = (storage: Storage, key: string) =>
  read<Draft>(
    storage,
    key,
    (v) =>
      record(v) &&
      typeof v.code === "string" &&
      whole(v.baseVersion) &&
      typeof v.dirty === "boolean" &&
      whole(v.cursor) &&
      strings(v.mine) &&
      typeof v.passed === "boolean",
  );

// A line of an unknown key shows the key's name, not an error: next-intl's fallback.
const line = (v: unknown) => record(v) && typeof ("key" in v ? v.key : v.text) === "string";
const shown = (v: unknown) =>
  v === undefined ||
  (record(v) &&
    [v.stdout, v.stderr].every((part) => record(part) && typeof part.text === "string"));

export const readConsole = (storage: Storage, key: string) =>
  read<SavedConsole>(
    storage,
    key,
    (v) => record(v) && Array.isArray(v.lines) && v.lines.every(line) && shown(v.shown),
  );

/** The site's keys in a storage, or none where it cannot be read. */
function siteKeys(storage: Storage): string[] {
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? "");
  return keys.filter((key) => key.startsWith(PREFIX));
}

/** At the start of a session: removes what is kept for any other user (section 4.4). */
export function removeOthers(storage: Storage, user: string) {
  for (const key of siteKeys(storage)) {
    if (key !== CLEARED && key.split(":")[2] !== user) storage.removeItem(key);
  }
}

/** At sign-out: removes everything this site keeps on the device, in both storages. */
export function clearDevice() {
  for (const name of ["localStorage", "sessionStorage"] as const) {
    try {
      const storage = window[name];
      for (const key of siteKeys(storage)) storage.removeItem(key);
    } catch {
      // Switched off: nothing is kept there.
    }
  }
  const storage = deviceStorage();
  if (storage && write(storage, CLEARED, Date.now())) storage.removeItem(CLEARED);
}
