import type { ChildProcess } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { type Open, withSession } from "./lighthouse-session";

// Lighthouse on a signed-in lesson page (plan for Phase 2, item LH0) and the path (T2c): the run and the judging.
// ./lighthouse-lesson.ts only wires it up. LHCI is the public pages' version.
export const CONFIG = "lighthouserc.lesson.json";
export const LHCI = "@lhci/cli@0.16.1";
export const REPORTS = ".lighthouseci";
export const TOKEN_VARIABLE = "LIGHTHOUSE_SESSION_TOKEN";
export const TITLE_AUDIT = "lesson-document-title";
// In performance and accessibility, the best run of each address (Lighthouse CI's own rule).
export const MIN_SCORE = 0.9;
const CATEGORIES = ["performance", "accessibility"] as const;
// Printed per run with its milliseconds: blocking time, and since issue #175 how fast the
// server answered and when the largest paint came, to tell a cold server from a slow page.
const TIMES = [
  ["total-blocking-time", "Total Blocking Time"],
  ["server-response-time", "server response time"],
  ["largest-contentful-paint", "Largest Contentful Paint"],
] as const;
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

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

/**
 * Each audited address, the title its page must have (from the course files, or for the path
 * page, item T2c, from the messages), and how often.
 */
export function expectedPages(root: string, config: Config): Expected[] {
  const { url, numberOfRuns } = config.ci.collect;
  return url.map((address) => {
    const match =
      /^http:\/\/localhost:\d+\/(en|ru)\/(?:courses\/([\w-]+)\/lessons\/(\d+)|path)$/.exec(address);
    if (!match) throw new Error(`${address} is not a lesson address, nor the path`);
    const [, locale = "", course, n = ""] = match;
    const read = (file: string) =>
      JSON.parse(
        readFileSync(path.join(root, course ? `content/courses/${course}` : "", file), "utf8"),
      );
    if (!course) {
      const title = (read(`messages/${locale}.json`) as { path: { heading: string } }).path.heading;
      return { url: address, title, runs: numberOfRuns };
    }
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
  audits?: Record<string, { details?: { title?: unknown }; numericValue?: unknown }>;
};

/** The best of the finite scores, -Infinity when there is none. */
const best = (scores: unknown[]) =>
  Math.max(...scores.filter((score): score is number => Number.isFinite(score)));

/** A value as printed: only a finite number is shown; else why there is none. */
const shown = (value: unknown) =>
  Number.isFinite(value) ? String(value) : value === undefined ? "missing" : "none";

/** Why the reports are not this run's audits of the lesson and path pages at 90 or more; [] if they are. */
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
    }
    // Lighthouse CI's rule for a category's minScore when the rc sets no aggregationMethod
    // ("optimistic": @lhci/utils 0.16.1 src/assertions.js:169, :86-98): the best finite score
    // of the runs; a run without the category fails. The step checks it itself. Each reason
    // that holds is its own line.
    for (const category of own.length > 0 ? CATEGORIES : []) {
      const scores = own.map((report) => report.categories?.[category]?.score);
      const say = (why: string) =>
        problems.push(`${url}: ${category} ${scores.map(shown).join(", ")}: ${why}`);
      const missing = scores.flatMap((score, i) => (score === undefined ? [i + 1] : []));
      if (missing.length > 0) say(`run ${missing.join(", ")} has no ${category} category`);
      const top = best(scores);
      if (top === -Infinity) say(`no run has a ${category} score`);
      else if (!(top >= MIN_SCORE)) say(`the best run, ${top}, is under ${MIN_SCORE}`);
    }
  }
  const known = new Set(expected.map(({ url }) => url));
  for (const report of reports) {
    if (!known.has(report.requestedUrl ?? ""))
      problems.push(`unexpected report of ${report.requestedUrl}`);
  }
  return problems;
}

/**
 * Every run's scores and times, and each address's best, one line each. They
 * hold only the configured addresses and numbers; they are printed through the token's guard.
 */
export function scoreLines(reports: Report[], expected: Expected[]): string[] {
  const lines = [
    `Lighthouse scores on the lesson and path pages (each address passes when its best run reaches ${MIN_SCORE} in both):`,
  ];
  for (const { url } of expected) {
    const own = reports.filter((report) => report.requestedUrl === url);
    if (own.length === 0) lines.push(`${url}: no reports`);
    const of = (category: string) => own.map((report) => report.categories?.[category]?.score);
    own.forEach((report, i) => {
      const [performance, accessibility] = CATEGORIES.map((c) => report.categories?.[c]?.score);
      const times = TIMES.map(([audit, name]) => {
        const time = report.audits?.[audit]?.numericValue;
        return `${name} ${Number.isFinite(time) ? `${Math.round(Number(time))} ms` : shown(time)}`;
      });
      lines.push(
        `${url} run ${i + 1}: performance ${shown(performance)}, accessibility ${shown(accessibility)}, ${times.join(", ")}`,
      );
    });
    if (own.length > 0)
      lines.push(`${url} best: ${CATEGORIES.map((c) => `${c} ${shown(best(of(c)))}`).join(", ")}`);
  }
  return lines;
}

/** The reports Lighthouse CI's collect step left in `dir`, in the order they were written. */
export const readReports = (dir: string): Report[] =>
  (existsSync(dir) ? readdirSync(dir) : [])
    .filter((name) => /^lhr-.*\.json$/.test(name))
    .sort()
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
    let token = "";
    const problems = await withSession(deps.open, async (given) => {
      token = given;
      if (stopped) return [];
      child = deps.spawn({ ...deps.env, [TOKEN_VARIABLE]: token });
      const outcome = await watch(child, token, deps.write);
      const found = readReports(reports);
      const print = guardOutput(token, deps.write.out);
      print.push(`${scoreLines(found, expected).join("\n")}\n`);
      print.end();
      return verdict(outcome, filesHolding(reports, token), found, expected, since);
    });
    return redact(stopped ? [`stopped by ${stopped}`, ...problems] : problems, token);
  } finally {
    for (const signal of SIGNALS) deps.signals.off(signal, onSignal);
  }
}

/** The step's own messages through the output's guard: a token in them is replaced, and fails. */
export function redact(problems: string[], token: string): string[] {
  if (!token) return problems;
  const clean: string[] = [];
  const guard = guardOutput(token, (text) => clean.push(...text.split("\n").filter(Boolean)));
  for (const problem of problems) guard.push(`${problem}\n`);
  return guard.leaked ? [...clean, "the session token was in the step's own messages"] : clean;
}

/** Prints what the step found; the exit code is 0 only when it found nothing at all. */
export function finish(problems: string[], write: Write): number {
  if (problems.length === 0) {
    write.out("Lighthouse ran signed in on the lesson and path pages; the session is removed.\n");
    return 0;
  }
  write.err(`Lighthouse on the lesson and path pages failed:\n${problems.join("\n")}\n`);
  return 1;
}
