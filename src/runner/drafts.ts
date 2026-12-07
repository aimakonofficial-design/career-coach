import type { ConsoleLine } from "./console-lines";
import type { LiveOutput } from "./stream";

/**
 * What this device keeps of a lesson (plan phase 2, section 4.4), per user, course and lesson:
 * the code, the version it is based on, whether the server lacks it, the caret, the texts
 * sent since the last confirmed save (the server may hold any of them) and a recorded pass.
 */
export type Draft = {
  code: string;
  baseVersion: number;
  dirty: boolean;
  cursor: number;
  mine: string[];
  passed: boolean;
};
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
/** The cookie set at sign-out, for the sign-in page to clear the device. */
export const SIGNED_OUT = "cc-signed-out";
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
const text = (v: unknown) => is(v) && typeof ("key" in v ? v.key : v.text) === "string";

/** A stored value read back, or null when missing, unreadable or of the wrong shape. */
function read<T>(storage: Storage, key: string, valid: (v: Data) => boolean): T | null {
  try {
    const value: unknown = JSON.parse(storage.getItem(key) ?? "null");
    return is(value) && valid(value) ? (value as T) : null;
  } catch {
    return null;
  }
}

export const readDraft = (storage: Storage, key: string) =>
  read<Draft>(storage, key, (v) =>
    [typeof v.code === "string", whole(v.baseVersion), whole(v.cursor)]
      .concat(typeof v.dirty === "boolean", typeof v.passed === "boolean")
      .concat(Array.isArray(v.mine) && v.mine.every((t) => typeof t === "string"))
      .every(Boolean),
  );

/** The last console output: its lines and what the program printed. */
export const readConsole = (storage: Storage, key: string) =>
  read<{ lines: ConsoleLine[]; shown?: LiveOutput }>(
    storage,
    key,
    // A line of an unknown key shows the key's name (next-intl's fallback), not an error.
    ({ lines, shown }) =>
      Array.isArray(lines) &&
      lines.every(text) &&
      (shown === undefined || (is(shown) && text(shown.stdout) && text(shown.stderr))),
  );

const siteKeys = (storage: Storage) =>
  Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? "").filter((key) =>
    key.startsWith(PREFIX),
  );

/** At the start of a session: removes what is kept for any other user (section 4.4). */
export function removeOthers(storage: Storage, user: string) {
  for (const key of siteKeys(storage))
    if (key !== CLEARED && key.split(":")[2] !== user) storage.removeItem(key);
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
