import type { ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import type { DatabaseRule, Db } from "../../e2e/database";

// Lighthouse on a signed-in lesson page (plan for Phase 2, item LH0): the run, the judging and
// the session. ./lighthouse-lesson.ts only wires it up. LHCI is the public pages' version.
export const CONFIG = "lighthouserc.lesson.json";
export const LHCI = "@lhci/cli@0.16.1";
export const REPORTS = ".lighthouseci";
export const TOKEN_VARIABLE = "LIGHTHOUSE_SESSION_TOKEN";
export const TITLE_AUDIT = "lesson-document-title";
export const MIN_SCORE = 0.9; // in performance and accessibility, every run of every address
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
export const TRACK = "frontier"; // opens Course 1, as the lesson journeys enrol their learners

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

/** Removes the session row and the learner (their enrolment goes with them), in any case. */
export async function removeSession(db: Db, { userId, token }: Session): Promise<void> {
  const removed = db.query("DELETE FROM sessions WHERE session_token = $1", [token]);
  await Promise.allSettled([removed]);
  await db.query("DELETE FROM users WHERE id = $1", [userId]);
  // Auth.js deletes a session it finds expired; then the audited page was sign-in.
  if ((await removed).rowCount !== 1)
    throw new Error("the session row was gone before the clean-up");
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Runs `run` with a new session, then removes it; a failed clean-up is added, never put first. */
export async function withSession(
  open: Open,
  run: (token: string) => Promise<string[]>,
): Promise<string[]> {
  const session = await open(createSession);
  const problems: string[] = [];
  try {
    problems.push(...(await run(session.token)));
  } catch (error) {
    problems.push(`the run failed: ${message(error)}`);
  }
  try {
    await open((db) => removeSession(db, session));
  } catch (error) {
    problems.push(`clean-up: ${message(error)}`);
  }
  return problems;
}

/** Passes output on line by line, the token replaced; `leaked` says whether it was there. */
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

/** The title as the browser shows it: React escapes exactly these five in text. */
const ESCAPES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#x27": "'" };
const unescape = (text: string) => text.replace(/&(amp|lt|gt|quot|#x27);/g, (_, e) => ESCAPES[e]!);

type Report = {
  requestedUrl?: string;
  finalDisplayedUrl?: string;
  mainDocumentUrl?: string;
  fetchTime?: string;
  runtimeError?: { code?: string };
  categories?: Record<string, { score?: number | null }>;
  audits?: Record<string, { details?: { title?: unknown } }>;
};

/** Why the reports are not this run's audits of the lesson pages at 90 or more; [] if they are. */
export function auditProblems(reports: Report[], expected: Expected[], since: number): string[] {
  const problems: string[] = [];
  for (const { url, title, runs } of expected) {
    const own = reports.filter((report) => report.requestedUrl === url);
    if (own.length !== runs) problems.push(`${url}: ${own.length} reports, not ${runs}`);
    for (const report of own) {
      if (!(Date.parse(report.fetchTime ?? "") >= since))
        problems.push(`${url}: a report from before this run (${report.fetchTime})`);
      if (report.runtimeError)
        problems.push(`${url}: Lighthouse error ${report.runtimeError.code}`);
      for (const key of ["finalDisplayedUrl", "mainDocumentUrl"] as const) {
        if (report[key] !== url) problems.push(`${url}: the audited page was ${report[key]}`);
      }
      const found = report.audits?.[TITLE_AUDIT]?.details?.title;
      const text = typeof found === "string" ? unescape(found) : null;
      if (text !== title) problems.push(`${url}: the page's title was ${JSON.stringify(text)}`);
      for (const category of ["performance", "accessibility"]) {
        const score = report.categories?.[category]?.score;
        if (!(typeof score === "number" && score >= MIN_SCORE))
          problems.push(`${url}: ${category} ${score ?? "missing"}, under ${MIN_SCORE}`);
      }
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

/** Removes the reports of earlier runs, so that only this run's can be judged. */
export function clearReports(dir: string): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    if (/^lhr-/.test(name) || name === "lesson-reports")
      rmSync(path.join(dir, name), { recursive: true });
  }
}

/** What Lighthouse CI did: its exit, or why it never ran; and whether it printed the token. */
export type Outcome = {
  code?: number | null;
  signal?: string | null;
  error?: string;
  leaked: boolean;
};

/** Every reason the step fails, given what Lighthouse CI did and what it left. */
export function verdict(
  outcome: Outcome,
  holding: string[],
  reports: Report[],
  expected: Expected[],
  since: number,
): string[] {
  const problems: string[] = [];
  if (outcome.error !== undefined) problems.push(`Lighthouse CI did not start: ${outcome.error}`);
  else if (outcome.code !== 0)
    problems.push(`Lighthouse CI ended with ${outcome.code ?? outcome.signal}`);
  if (outcome.leaked) problems.push("the session token was in Lighthouse CI's output");
  for (const file of holding) problems.push(`the session token is in ${file}`);
  return [...problems, ...auditProblems(reports, expected, since)];
}

export type Child = Pick<ChildProcess, "stdout" | "stderr" | "on">;

/** Passes the child's output on through the guard and waits for it to end or fail to start. */
export function watch(child: Child, token: string, write: Write): Promise<Outcome> {
  const out = guardOutput(token, write.out);
  const err = guardOutput(token, write.err);
  child.stdout?.on("data", (chunk) => out.push(String(chunk)));
  child.stderr?.on("data", (chunk) => err.push(String(chunk)));
  return new Promise((done) => {
    let ended = false;
    const end = (outcome: Omit<Outcome, "leaked">) => {
      if (ended) return;
      ended = true;
      out.end();
      err.end();
      done({ ...outcome, leaked: out.leaked || err.leaked });
    };
    child.on("error", (error) => end({ error: error.message }));
    child.on("close", (code, signal) => end({ code, signal }));
  });
}

type Write = { out: (text: string) => void; err: (text: string) => void };
export type Deps = {
  root: string;
  open: Open;
  spawn: (env: NodeJS.ProcessEnv) => Child; // Lighthouse CI, in a process group of its own
  stop: (child: Child, signal: NodeJS.Signals) => void; // that whole group
  portTaken: (port: number) => Promise<boolean>;
  signals: Pick<NodeJS.Process, "on" | "off">;
  env: NodeJS.ProcessEnv;
  now: () => number;
  write: Write;
};

/**
 * The step. Refuses a taken port; any signal stops Lighthouse CI's whole group and fails it.
 * Clears old reports, makes the session, runs, judges, removes the session.
 */
export async function lessonLighthouse(deps: Deps): Promise<string[]> {
  const config = JSON.parse(readFileSync(path.join(deps.root, CONFIG), "utf8")) as Config;
  const expected = expectedPages(deps.root, config);
  const reports = path.join(deps.root, REPORTS);
  let stopped: string | null = null;
  let child: Child | null = null;
  // SIGINT to the whole group: puppeteer and Lighthouse then close the Chrome each started (in
  // a group of its own, which a group kill does not reach). SIGKILL ten seconds later.
  const onSignal = (signal: NodeJS.Signals) => {
    stopped ??= signal;
    if (!child) return;
    deps.stop(child, "SIGINT");
    const running = child;
    setTimeout(() => deps.stop(running, "SIGKILL"), 10_000).unref();
  };
  for (const signal of SIGNALS) deps.signals.on(signal, onSignal);
  try {
    const port = Number(new URL(expected[0]?.url ?? "http://localhost:3000").port);
    if (await deps.portTaken(port))
      return [`port ${port} is in use: stop what listens there; the step starts its own server`];
    clearReports(reports);
    const since = deps.now();
    const problems = await withSession(deps.open, async (token) => {
      if (stopped) return [];
      child = deps.spawn({ ...deps.env, [TOKEN_VARIABLE]: token });
      const outcome = await watch(child, token, deps.write);
      return verdict(outcome, filesHolding(reports, token), readReports(reports), expected, since);
    });
    return stopped ? [`stopped by ${stopped}`, ...problems] : problems;
  } finally {
    for (const signal of SIGNALS) deps.signals.off(signal, onSignal);
  }
}
