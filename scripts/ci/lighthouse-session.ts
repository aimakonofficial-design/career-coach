import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { DatabaseRule, Db } from "../../e2e/database";

/**
 * Lighthouse on a signed-in lesson page (plan for Phase 2, item LH0): the judging, and the
 * session it signs in with. The command is ./lighthouse-lesson.ts.
 */
export const CONFIG = "lighthouserc.lesson.json";
/** The same Lighthouse CI as the public pages' step in .github/workflows/ci.yml. */
export const LHCI = "@lhci/cli@0.16.1";
/** Where Lighthouse CI keeps its reports. */
export const REPORTS = ".lighthouseci";
export const TOKEN_VARIABLE = "LIGHTHOUSE_SESSION_TOKEN";
export const TITLE_AUDIT = "lesson-document-title";
/** The track that opens Course 1, as the lesson journeys enrol their learners. */
export const TRACK = "frontier";

/** A test or CI database only: unlike the journeys, never the development one. */
export const SESSION_DATABASE: DatabaseRule = {
  name: /^[A-Za-z0-9_]+_(test|ci)$/,
  refusal: "The Lighthouse session is made only in a database whose name ends in _test or _ci",
};

export type Session = { userId: string; token: string };
type Open = <T>(action: (db: Db) => Promise<T>) => Promise<T>;

/** A learner enrolled for Course 1 with a session of one hour, in one statement. */
export async function createSession(db: Db): Promise<Session> {
  const tag = randomBytes(6).toString("hex");
  const session = { userId: `e2e-lighthouse-${tag}`, token: randomBytes(32).toString("hex") };
  await db.query(
    `WITH learner AS (
       INSERT INTO users (id, email, updated_at) VALUES ($1, $2, now()) RETURNING id
     ), enrolled AS (
       INSERT INTO enrollments (id, user_id, track_id, updated_at)
       SELECT id, id, $3, now() FROM learner
     )
     INSERT INTO sessions (id, session_token, user_id, expires, updated_at)
     SELECT id, $4, id, (now() AT TIME ZONE 'utc') + interval '1 hour', now() FROM learner`,
    // `e2e-` addresses: a journey's clean-up removes one a crash left behind, a day later.
    [session.userId, `e2e-lighthouse${tag}-lesson@example.test`, TRACK, session.token],
  );
  return session;
}

/** Removes the session row, then the learner (their enrolment goes with them). */
export async function removeSession(db: Db, { userId, token }: Session): Promise<void> {
  const removed = await db.query("DELETE FROM sessions WHERE session_token = $1", [token]);
  await db.query("DELETE FROM users WHERE id = $1", [userId]);
  if (removed.rowCount !== 1) throw new Error("The Lighthouse session row was not there to remove");
}

/** Runs `run` with a new session's token; the session is removed however `run` ends. */
export async function withSession<T>(open: Open, run: (token: string) => Promise<T>): Promise<T> {
  const session = await open(createSession);
  try {
    return await run(session.token);
  } finally {
    await open((db) => removeSession(db, session));
  }
}

/**
 * Passes output on line by line; a line holding the token is passed on with the token
 * replaced, and `leaked` turns true so that the run fails.
 */
export function guardOutput(secret: string, write: (text: string) => void) {
  let pending = "";
  const state = { leaked: false };
  const emit = (text: string) => {
    if (text.includes(secret)) state.leaked = true;
    write(text.split(secret).join("[session token]"));
  };
  return Object.assign(state, {
    push(chunk: string) {
      pending += chunk;
      const end = pending.lastIndexOf("\n");
      if (end < 0) return;
      emit(pending.slice(0, end + 1));
      pending = pending.slice(end + 1);
    },
    end() {
      if (pending) emit(pending);
      pending = "";
    },
  });
}

/** Files under `dir` (relative paths) that hold `secret`. */
export function filesHolding(dir: string, secret: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => readFileSync(file).includes(secret))
    .map((file) => path.relative(dir, file));
}

type Expected = { url: string; title: string; runs: number };
type Config = { ci: { collect: { url: string[]; numberOfRuns: number } } };

/** Each audited address, the title its page must have (from the course files), and how often. */
export function expectedPages(root: string, config: Config): Expected[] {
  const { url, numberOfRuns } = config.ci.collect;
  return url.map((address) => {
    const match = /^http:\/\/localhost:\d+\/(en|ru)\/courses\/([\w-]+)\/lessons\/(\d+)$/.exec(
      address,
    );
    if (!match) throw new Error(`${address} is not a lesson address`);
    const [, locale = "", course = "", n = ""] = match;
    const read = (file: string) =>
      JSON.parse(readFileSync(path.join(root, "content/courses", course, file), "utf8"));
    const screen = (read(`screens.${locale}.json`) as { title: string }[])[Number(n) - 1];
    const courseTitle = (read("course.json") as { title: Record<string, string> }).title[locale];
    if (!screen || !courseTitle) throw new Error(`${address} has no lesson in the course files`);
    return { url: address, title: `${screen.title} · ${courseTitle}`, runs: numberOfRuns };
  });
}

/** The title as the server escaped it (React escapes & < > " and '), as the browser shows it. */
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescape = (text: string) =>
  text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos);/gi, (all, raw: string) => {
    const name = raw.toLowerCase();
    if (!name.startsWith("#")) return NAMED[name] ?? all;
    const code = name[1] === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });

type Report = {
  requestedUrl?: string;
  finalDisplayedUrl?: string;
  mainDocumentUrl?: string;
  runtimeError?: { code?: string };
  audits?: Record<string, { details?: { title?: unknown } }>;
};

/** Why the reports are not of the lesson pages, each run of each address; empty when they are. */
export function auditProblems(reports: Report[], expected: Expected[]): string[] {
  const problems: string[] = [];
  for (const { url, title, runs } of expected) {
    const own = reports.filter((report) => report.requestedUrl === url);
    if (own.length !== runs) problems.push(`${url}: ${own.length} reports, not ${runs}`);
    for (const report of own) {
      if (report.runtimeError)
        problems.push(`${url}: Lighthouse error ${report.runtimeError.code}`);
      for (const key of ["finalDisplayedUrl", "mainDocumentUrl"] as const) {
        if (report[key] !== url) problems.push(`${url}: the audited page was ${report[key]}`);
      }
      const found = report.audits?.[TITLE_AUDIT]?.details?.title;
      const text = typeof found === "string" ? unescape(found) : null;
      if (text !== title) problems.push(`${url}: the page's title was ${JSON.stringify(text)}`);
    }
  }
  const known = new Set(expected.map(({ url }) => url));
  for (const report of reports) {
    if (!known.has(report.requestedUrl ?? ""))
      problems.push(`unexpected report of ${report.requestedUrl}`);
  }
  return problems;
}

/** The reports Lighthouse CI's collect step left in `dir`. */
export const readReports = (dir: string): Report[] =>
  (existsSync(dir) ? readdirSync(dir) : [])
    .filter((name) => /^lhr-.*\.json$/.test(name))
    .map((name) => JSON.parse(readFileSync(path.join(dir, name), "utf8")) as Report);
