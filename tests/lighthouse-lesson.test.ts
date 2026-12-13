import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../e2e/database";
import {
  auditProblems,
  CONFIG,
  expectedPages,
  filesHolding,
  guardOutput,
  LHCI,
  lessonLighthouse,
  finish,
  redact,
  MIN_SCORE,
  readReports,
  clearReports,
  REPORTS,
  type Child,
  type Deps,
  TITLE_AUDIT,
  TOKEN_VARIABLE,
} from "../scripts/ci/lighthouse-step";

const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
type Rc = {
  ci: {
    collect: {
      url: string[];
      numberOfRuns: number;
      startServerCommand: string;
      puppeteerScript: string;
      settings: { formFactor: string; configPath: string };
    };
    assert: { assertions: Record<string, unknown> };
    upload: { outputDir: string };
  };
};
const lesson = JSON.parse(read(CONFIG)) as Rc;
const publicPages = JSON.parse(read("lighthouserc.json")) as Rc;

// No test may reach a real server: one that calls the warm-up without its own fake fails here.
beforeEach(() => {
  vi.stubGlobal("fetch", () => {
    throw new Error("a test sent a request without its own fake fetch");
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A database that records every statement and its values, and answers a delete with one row. */
function recordingDb(name = "career_coach_ci") {
  const statements: { text: string; values: unknown[] }[] = [];
  const db = {
    query: async (text: string, values: unknown[] = []) => {
      statements.push({ text, values });
      return { rows: [{ name }], rowCount: 1 };
    },
  } as unknown as Db;
  return { db, statements };
}

describe("the token never leaves the run", () => {
  it("output holding it is passed on without it, and marked as a leak", () => {
    const written: string[] = [];
    const guard = guardOutput("s3cr3t", (text) => written.push(text));
    guard.push("Running Lighthouse 2 time(s)\nRun #1...");
    expect(guard.leaked).toBe(false);
    // Split across chunks, as a pipe may deliver it.
    guard.push("done s3c");
    guard.push("r3t\nlast line without an end");
    guard.end();
    expect(written.join("")).toBe(
      "Running Lighthouse 2 time(s)\nRun #1...done [session token]\nlast line without an end",
    );
    expect(guard.leaked).toBe(true);
  });

  it("a report file holding it is found, however deep", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "lh0-"));
    try {
      mkdirSync(path.join(dir, "lesson-reports"));
      writeFileSync(path.join(dir, "lhr-1.json"), '{"ok":true}');
      writeFileSync(path.join(dir, "lesson-reports", "a.html"), "<p>s3cr3t</p>");
      expect(filesHolding(dir, "s3cr3t")).toEqual([path.join("lesson-reports", "a.html")]);
      expect(filesHolding(dir, "other")).toEqual([]);
      expect(filesHolding(path.join(dir, "missing"), "s3cr3t")).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reaches the browser only as the session cookie, and leaves Lighthouse CI's environment", async () => {
    const file = path.join(root, lesson.ci.collect.puppeteerScript);
    const load = () => {
      const require = createRequire(import.meta.url);
      delete require.cache[require.resolve(file)];
      return require(file) as (browser: unknown, context: { url: string }) => Promise<void>;
    };
    const cookies: unknown[] = [];
    const browser = { setCookie: async (...set: unknown[]) => void cookies.push(...set) };
    const url = lesson.ci.collect.url[0]!;
    // The warm-up's requests (issue #175) go to this fake, never to a server.
    const asked: string[] = [];
    vi.stubGlobal("fetch", (address: URL) => {
      asked.push(String(address));
      return Promise.resolve(new Response("", { status: 200 }));
    });
    vi.stubEnv(TOKEN_VARIABLE, "");
    await expect(load()(browser, { url })).rejects.toThrow(/No session/);
    vi.stubEnv(TOKEN_VARIABLE, "s3cr3t");
    const script = load();
    // Taken once when loaded; what Lighthouse CI starts after that does not inherit it.
    expect(process.env[TOKEN_VARIABLE]).toBeUndefined();
    await script(browser, { url });
    await script(browser, { url: lesson.ci.collect.url[1]! });
    const cookie = {
      name: "authjs.session-token",
      value: "s3cr3t",
      url: "http://localhost:3000",
      httpOnly: true,
      sameSite: "Lax",
    };
    expect(cookies).toEqual([cookie, cookie]);
    const tests = (locale: string) =>
      `http://localhost:3000/api/courses/w01-python-that-runs-unattended/lessons/2/tests?locale=${locale}`;
    expect(asked).toEqual([url, tests("en"), lesson.ci.collect.url[1]!, tests("ru")]);
    vi.unstubAllGlobals();
  });
});

/** When the run under test began: the reports below were made five minutes later. */
const SINCE = Date.parse("2026-12-02T10:00:00Z");

describe("which page was audited", () => {
  const expected = expectedPages(root, lesson);
  const report = (url: string, title: string) => ({
    requestedUrl: url,
    finalDisplayedUrl: url,
    mainDocumentUrl: url,
    fetchTime: "2026-12-02T10:05:00.000Z",
    categories: { performance: { score: 0.95 }, accessibility: { score: 1 } },
    audits: { [TITLE_AUDIT]: { details: { title } } },
  });
  const good = () => expected.flatMap(({ url, title }) => [report(url, title), report(url, title)]);

  it("the lesson's address and title from the course files, and the path's from the messages (T2c), in English and in Russian", () => {
    expect(expected).toEqual([
      {
        url: "http://localhost:3000/en/courses/w01-python-that-runs-unattended/lessons/2",
        title: "Generators: one item at a time · Python that runs unattended",
        runs: 2,
      },
      {
        url: "http://localhost:3000/ru/courses/w01-python-that-runs-unattended/lessons/2",
        title: "Генераторы: по одному элементу · Python, который работает без присмотра",
        runs: 2,
      },
      { url: "http://localhost:3000/en/path", title: "Your path", runs: 2 },
      { url: "http://localhost:3000/ru/path", title: "Ваш путь", runs: 2 },
    ]);
    expect(() =>
      expectedPages(root, {
        ci: { collect: { url: ["http://localhost:3000/en/path/x"], numberOfRuns: 1 } },
      }),
    ).toThrow(/not a lesson address, nor the path/);
    expect(() =>
      expectedPages(root, {
        ci: { collect: { url: ["http://localhost:3000/en/sign-in"], numberOfRuns: 1 } },
      }),
    ).toThrow(/not a lesson address/);
    expect(() =>
      expectedPages(root, {
        ci: { collect: { url: [expected[0]!.url.replace(/2$/, "99")], numberOfRuns: 1 } },
      }),
    ).toThrow(/no lesson/);
  });

  it("passes when every run of each address ended on the lesson with its title", () => {
    expect(auditProblems(good(), expected, SINCE)).toEqual([]);
    // A title as React escapes it (exactly & < > " and '), in both runs.
    const url = expected[0]!.url;
    const title = `"Rock" & 'roll' <1> · ü`;
    const sent = "&quot;Rock&quot; &amp; &#x27;roll&#x27; &lt;1&gt; · ü";
    const page = { url, title, runs: 2 };
    expect(auditProblems([report(url, sent), report(url, sent)], [page], SINCE)).toEqual([]);
    expect(auditProblems([report(url, sent), report(url, title)], [page], SINCE)).toEqual([]);
    // Anything else stays as it was sent, and so does not match.
    for (const other of ["&#39;", "&AMP;", "&nbsp;", "&#x110000;"]) {
      expect(auditProblems([report(url, other), report(url, sent)], [page], SINCE)).toEqual([
        `${url}: the page's title was ${JSON.stringify(other)}`,
      ]);
    }
  });

  it("fails when the page audited was sign-in, another lesson, or had another title", () => {
    const [en] = expected as [(typeof expected)[0]];
    const signIn = good();
    signIn[0]!.finalDisplayedUrl = "http://localhost:3000/en/sign-in";
    signIn[0]!.mainDocumentUrl = "http://localhost:3000/en/sign-in";
    expect(auditProblems(signIn, expected, SINCE)).toEqual([
      `${en.url}: the audited page was http://localhost:3000/en/sign-in`,
      `${en.url}: the audited page was http://localhost:3000/en/sign-in`,
    ]);

    const notFound = good();
    notFound[1]!.audits[TITLE_AUDIT]!.details.title = "Page not found";
    expect(auditProblems(notFound, expected, SINCE)).toEqual([
      `${en.url}: the page's title was "Page not found"`,
    ]);

    const noTitle: Parameters<typeof auditProblems>[0] = good();
    noTitle[0]!.audits = {};
    expect(auditProblems(noTitle, expected, SINCE)).toEqual([
      `${en.url}: the page's title was null`,
    ]);
  });

  // Lighthouse CI's rule with no aggregationMethod (@lhci/utils 0.16.1, src/assertions.js:169
  // and :86-98): the best of the runs' finite scores; a run without the category fails.
  it("judges each address's scores as Lighthouse CI does: the best run must reach 0.9", () => {
    const url = expected[0]!.url;
    const page = { ...expected[0]!, runs: 2 };
    const runs = (...performance: unknown[]) =>
      performance.map((score) => ({
        ...report(url, page.title),
        categories: {
          accessibility: { score: 1 },
          ...(score === undefined ? {} : { performance: { score } }),
        },
      })) as Parameters<typeof auditProblems>[0];
    expect(auditProblems(runs(0.88, 0.93), [page], SINCE)).toEqual([]);
    expect(auditProblems(runs(0.93, 0.88), [page], SINCE)).toEqual([]);
    expect(auditProblems(runs(0.9, 0.9), [page], SINCE)).toEqual([]);
    expect(auditProblems(runs(0.88, 0.89), [page], SINCE)).toEqual([
      `${url}: performance 0.88, 0.89: the best run, 0.89, is under 0.9`,
    ]);
    // A run with no score is left out, as Lighthouse CI leaves it out; none at all fails.
    expect(auditProblems(runs(null, 0.95), [page], SINCE)).toEqual([]);
    expect(auditProblems(runs(null, null), [page], SINCE)).toEqual([
      `${url}: performance none, none: no run has a performance score`,
    ]);
    // A run without the category fails, as it fails Lighthouse CI's assertion.
    expect(auditProblems(runs(undefined, 0.99), [page], SINCE)).toEqual([
      `${url}: performance missing, 0.99: run 1 has no performance category`,
    ]);
    // Every reason that holds is given, each on its own line.
    expect(auditProblems(runs(undefined, null), [page], SINCE)).toEqual([
      `${url}: performance missing, none: run 1 has no performance category`,
      `${url}: performance missing, none: no run has a performance score`,
    ]);
    expect(auditProblems(runs(0.5, undefined), [page], SINCE)).toEqual([
      `${url}: performance 0.5, missing: run 2 has no performance category`,
      `${url}: performance 0.5, missing: the best run, 0.5, is under 0.9`,
    ]);
    // One run missing fails on the count, whatever the other scored.
    expect(auditProblems(runs(0.99), [page], SINCE)).toEqual([`${url}: 1 reports, not 2`]);
    // Accessibility is judged the same way.
    const blind = runs(0.99, 0.99).map((run) => ({
      ...run,
      categories: { ...run.categories, accessibility: { score: 0.85 } },
    }));
    expect(auditProblems(blind, [page], SINCE)).toEqual([
      `${url}: accessibility 0.85, 0.85: the best run, 0.85, is under 0.9`,
    ]);
  });

  it("passes and fails on exactly the scores the earlier rule did (only the messages changed)", () => {
    const url = expected[0]!.url;
    // The rule as it stood before the messages were split (merged in #127), unchanged.
    const before = (scores: unknown[]) => {
      const best = Math.max(...scores.filter((score): score is number => Number.isFinite(score)));
      return scores.length > 0 && (scores.includes(undefined) || !(best >= MIN_SCORE));
    };
    const values = [undefined, null, "0.95", 0, 0.5, 0.89, 0.9, 0.91, 1];
    const combos: unknown[][] = [[]];
    for (let size = 1; size <= 3; size++) {
      for (const combo of combos.filter((c) => c.length === size - 1)) {
        for (const value of values) combos.push([...combo, value]);
      }
    }
    expect(combos).toHaveLength(1 + 9 + 81 + 729);
    for (const scores of combos) {
      const reports = scores.map((score) => ({
        ...report(url, expected[0]!.title),
        categories: {
          accessibility: { score: 1 },
          ...(score === undefined ? {} : { performance: { score } }),
        },
      })) as Parameters<typeof auditProblems>[0];
      const page = { ...expected[0]!, runs: scores.length };
      const fails = auditProblems(reports, [page], SINCE).some((p) => p.includes("performance"));
      expect([scores, fails]).toEqual([scores, before(scores)]);
    }
  });

  it("fails on a report made before this run, or with no time", () => {
    const [en] = expected as [(typeof expected)[0]];
    const old: Parameters<typeof auditProblems>[0] = good();
    old[0]!.fetchTime = "2026-12-02T09:59:59.999Z";
    delete old[1]!.fetchTime;
    expect(auditProblems(old, expected, SINCE)).toEqual([
      `${en.url}: a report from before this run (2026-12-02T09:59:59.999Z)`,
      `${en.url}: a report from before this run (undefined)`,
    ]);
  });

  it("fails when a run is missing, errored, or audited an address not asked for", () => {
    const [en, ru] = expected as [(typeof expected)[0], (typeof expected)[0]];
    expect(auditProblems(good().slice(1), expected, SINCE)).toEqual([
      `${en.url}: 1 reports, not 2`,
    ]);
    expect(auditProblems([], expected, SINCE)).toEqual(
      expected.map(({ url }) => `${url}: 0 reports, not 2`),
    );
    const errored = good();
    Object.assign(errored[2]!, { runtimeError: { code: "ERRORED_DOCUMENT_REQUEST" } });
    expect(auditProblems(errored, expected, SINCE)).toEqual([
      `${ru.url}: Lighthouse error ERRORED_DOCUMENT_REQUEST`,
    ]);
    const extra = [...good(), report("http://localhost:3000/en/sign-in", "Sign in")];
    expect(auditProblems(extra, expected, SINCE)).toEqual([
      "unexpected report of http://localhost:3000/en/sign-in",
    ]);
  });

  it("the title audit reads the first <title> the server sent, and fails without one", async () => {
    const config = (
      (await import(
        pathToFileURL(path.join(root, lesson.ci.collect.settings.configPath)).href
      )) as {
        default: {
          extends: string;
          categories: Record<string, { auditRefs: { id: string }[] }>;
          audits: {
            implementation: {
              meta: Record<string, unknown>;
              audit: (artifacts: { MainDocumentContent: string }) => {
                score: number;
                details: { title: string | null };
              };
            };
          }[];
        };
      }
    ).default;
    expect(config.extends).toBe("lighthouse:default");
    // Lighthouse drops an audit in no category; its own category leaves the others alone.
    expect(config.categories).toEqual({
      "lesson-page": { title: "Lesson page", auditRefs: [{ id: TITLE_AUDIT, weight: 1 }] },
    });
    const [{ implementation }] = config.audits as [(typeof config.audits)[0]];
    expect(implementation.meta).toMatchObject({
      id: TITLE_AUDIT,
      requiredArtifacts: ["MainDocumentContent"],
    });
    for (const key of ["title", "failureTitle", "description"]) {
      expect(implementation.meta[key]).toEqual(expect.any(String));
    }
    const html = `<html><head><meta charset="utf-8"><title>A &amp; B · C</title></head><body><svg><title>icon</title></svg></body></html>`;
    expect(implementation.audit({ MainDocumentContent: html })).toEqual({
      score: 1,
      details: { type: "debugdata", title: "A &amp; B · C" },
    });
    expect(implementation.audit({ MainDocumentContent: "<html><body>x</body></html>" })).toEqual({
      score: 0,
      details: { type: "debugdata", title: null },
    });
  });
});

describe("lighthouserc.lesson.json", () => {
  it("holds the lesson page to the public pages' gate: 90 for performance and accessibility", () => {
    expect(MIN_SCORE).toBe(0.9);
    expect(lesson.ci.assert).toEqual(publicPages.ci.assert);
    expect(lesson.ci.assert.assertions).toEqual({
      "categories:performance": ["error", { minScore: 0.9 }],
      "categories:accessibility": ["error", { minScore: 0.9 }],
    });
    // The step's own check applies Lighthouse CI's default aggregation; the rc must not set
    // another, here or on an assertion, or the two would judge differently.
    expect(JSON.stringify(lesson)).not.toMatch(/aggregationMethod|assertMatrix|preset/);
  });

  it("audits like the public pages' run: the same server, form factor and number of runs", () => {
    const [own, theirs] = [lesson.ci.collect, publicPages.ci.collect];
    // The same command, without the token in the server's environment.
    expect(own.startServerCommand).toBe(`env -u ${TOKEN_VARIABLE} ${theirs.startServerCommand}`);
    // The same browser and sandbox: Lighthouse CI picks the Chrome it picks for the public
    // pages (no chromePath here, none on the command line) and launches it with no flags.
    expect(Object.keys(own).sort()).toEqual(
      [
        "numberOfRuns",
        "puppeteerScript",
        "settings",
        "startServerCommand",
        "startServerReadyPattern",
        "url",
      ].sort(),
    );
    expect(Object.keys(own.settings).sort()).toEqual(["configPath", "formFactor"]);
    expect(read("scripts/ci/lighthouse-lesson.ts")).not.toMatch(
      /chromePath|no-sandbox|chromeFlags/,
    );
    expect(own.settings.formFactor).toBe(theirs.settings.formFactor);
    expect(own.numberOfRuns).toBe(theirs.numberOfRuns);
    expect(new URL(own.url[0]!).origin).toBe(new URL(theirs.url[0]!).origin);
    // Its reports go beside the public pages' ones, never over them.
    expect(lesson.ci.upload.outputDir).not.toBe(publicPages.ci.upload.outputDir);
    expect(lesson.ci.upload.outputDir.startsWith(`${REPORTS}/`)).toBe(true);
  });

  it("is run by the CI step with the Lighthouse CI the public pages use", () => {
    const ci = read(".github/workflows/ci.yml");
    expect(ci).toContain(`run: pnpm dlx ${LHCI} autorun\n`);
    expect(ci).toContain("run: pnpm exec tsx scripts/ci/lighthouse-lesson.ts\n");
  });
});

describe("the step", () => {
  /** A Lighthouse CI process that says `lines` and then does what `end` says. */
  function fakeChild() {
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stderr: new PassThrough(),
    });
    return child;
  }
  type Fake = ReturnType<typeof fakeChild>;

  /** A copy of the repository's config and course files, with reports to judge. */
  function workspace() {
    const dir = mkdtempSync(path.join(tmpdir(), "lh0-step-"));
    writeFileSync(path.join(dir, CONFIG), read(CONFIG));
    const course = "content/courses/w01-python-that-runs-unattended";
    mkdirSync(path.join(dir, course), { recursive: true });
    for (const file of ["course.json", "screens.en.json", "screens.ru.json"]) {
      writeFileSync(path.join(dir, course, file), read(`${course}/${file}`));
    }
    mkdirSync(path.join(dir, "messages"));
    for (const file of ["messages/en.json", "messages/ru.json"]) {
      writeFileSync(path.join(dir, file), read(file));
    }
    mkdirSync(path.join(dir, REPORTS));
    return dir;
  }

  /** Writes the reports a good run leaves: two for each address. */
  function goodReports(dir: string, at = "2026-12-02T10:05:00.000Z", performance = 0.99) {
    expectedPages(dir, lesson).forEach(({ url, title }, i) => {
      for (const run of [0, 1]) {
        writeFileSync(
          path.join(dir, REPORTS, `lhr-${i}${run}.json`),
          JSON.stringify({
            requestedUrl: url,
            finalDisplayedUrl: url,
            mainDocumentUrl: url,
            fetchTime: at,
            categories: { performance: { score: performance }, accessibility: { score: 1 } },
            audits: {
              [TITLE_AUDIT]: { details: { title } },
              "total-blocking-time": { numericValue: 120.4 + i * 100 + run },
              "server-response-time": { numericValue: 30.6 + run },
              "largest-contentful-paint": { numericValue: 1500.4 + i + run },
            },
          }),
        );
      }
    });
  }

  type Script = (child: Fake, env: NodeJS.ProcessEnv, dir: string, signals: EventEmitter) => void;
  /** Runs the step with fakes; `script` plays Lighthouse CI. */
  async function step(
    script: Script,
    options: {
      taken?: boolean;
      dir?: string;
      whileChecking?: (signals: EventEmitter) => void;
      /** Makes starting Lighthouse CI throw this message, with the token in place of TOKEN. */
      spawnThrows?: string;
    } = {},
  ) {
    const dir = options.dir ?? workspace();
    const { db, statements } = recordingDb();
    const signals = new EventEmitter();
    const stops: string[] = [];
    const written: string[] = [];
    const envs: NodeJS.ProcessEnv[] = [];
    let token = "";
    const deps: Deps = {
      root: dir,
      open: (action) => action(db),
      spawn: (env) => {
        envs.push(env);
        token = env[TOKEN_VARIABLE] ?? "";
        if (options.spawnThrows) throw new Error(options.spawnThrows.replace("TOKEN", token));
        const child = fakeChild();
        setImmediate(() => script(child, env, dir, signals));
        return child as unknown as Child;
      },
      stop: (_child, signal) => void stops.push(signal),
      portTaken: async () => {
        options.whileChecking?.(signals);
        return options.taken ?? false;
      },
      signals: signals as unknown as Deps["signals"],
      env: { PATH: "/bin" } as unknown as NodeJS.ProcessEnv,
      now: () => SINCE,
      write: { out: (text) => written.push(text), err: (text) => written.push(text) },
    };
    try {
      const problems = await lessonLighthouse(deps);
      return { problems, statements, stops, written: written.join(""), envs, token, signals };
    } finally {
      if (!options.dir) rmSync(dir, { recursive: true, force: true });
    }
  }
  const removed = (statements: { text: string }[]) =>
    statements.filter(({ text }) => text.startsWith("DELETE")).length;

  it("passes on a good run, giving the token to Lighthouse CI only, and removes the session", async () => {
    const result = await step((child, _env, dir) => {
      goodReports(dir);
      child.stdout.end("Done running autorun.\n");
      child.emit("close", 0, null);
    });
    expect(result.problems).toEqual([]);
    expect(result.envs).toEqual([{ PATH: "/bin", [TOKEN_VARIABLE]: result.token }]);
    expect(result.token).toMatch(/^[0-9a-f]{64}$/);
    expect(result.written).toBe(`Done running autorun.\n${scores(0.99)}`);
    expect(removed(result.statements)).toBe(2);
    expect(result.signals.listenerCount("SIGINT")).toBe(0);
  });

  /** What the step prints after a run that left goodReports(dir, _, performance). */
  const scores = (performance: number) =>
    [
      `Lighthouse scores on the lesson and path pages (each address passes when its best run reaches ${MIN_SCORE} in both):`,
      ...expectedPages(root, lesson).flatMap(({ url }, i) => [
        `${url} run 1: performance ${performance}, accessibility 1, Total Blocking Time ${120 + i * 100} ms, server response time 31 ms, Largest Contentful Paint ${1500 + i} ms`,
        `${url} run 2: performance ${performance}, accessibility 1, Total Blocking Time ${121 + i * 100} ms, server response time 32 ms, Largest Contentful Paint ${1501 + i} ms`,
        `${url} best: performance ${performance}, accessibility 1`,
      ]),
      "",
    ].join("\n");

  it("prints every run's scores and each address's best, on a failure too", async () => {
    const low = await step((child, _env, dir) => {
      goodReports(dir, undefined, 0.62);
      child.emit("close", 0, null);
    });
    expect(low.written).toBe(scores(0.62));
    expect(low.problems).toHaveLength(expectedPages(root, lesson).length);
    // A missing report, category or time is printed as such; the best is of the finite scores.
    const odd = await step((child, _env, dir) => {
      goodReports(dir);
      const file = path.join(dir, REPORTS, "lhr-01.json");
      const run = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
      const audits = { ...(run.audits as Record<string, unknown>) };
      delete audits["server-response-time"];
      delete audits["largest-contentful-paint"];
      writeFileSync(
        file,
        JSON.stringify({ ...run, audits, categories: { performance: { score: null } } }),
      );
      for (const name of ["lhr-10.json", "lhr-11.json"]) rmSync(path.join(dir, REPORTS, name));
      child.emit("close", 0, null);
    });
    const [en, ru] = expectedPages(root, lesson).map(({ url }) => url);
    expect(odd.written.split("\n").slice(1, 5)).toEqual([
      `${en} run 1: performance 0.99, accessibility 1, Total Blocking Time 120 ms, server response time 31 ms, Largest Contentful Paint 1500 ms`,
      `${en} run 2: performance none, accessibility missing, Total Blocking Time 121 ms, server response time missing, Largest Contentful Paint missing`,
      `${en} best: performance 0.99, accessibility 1`,
      `${ru}: no reports`,
    ]);
  });

  it("never prints the token with the scores, wherever a report holds it", async () => {
    const result = await step((child, env, dir) => {
      goodReports(dir);
      const token = String(env[TOKEN_VARIABLE]);
      const file = path.join(dir, REPORTS, "lhr-00.json");
      const run = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
      writeFileSync(
        file,
        JSON.stringify({
          ...run,
          categories: { performance: { score: token }, accessibility: { score: `${token}` } },
          audits: {
            ...(run.audits as object),
            "total-blocking-time": { numericValue: token },
            "server-response-time": { numericValue: token },
            "largest-contentful-paint": { numericValue: token },
          },
        }),
      );
      const extra = { ...run, requestedUrl: `${String(run.requestedUrl)}?${token}` };
      writeFileSync(path.join(dir, REPORTS, "lhr-99.json"), JSON.stringify(extra));
      child.emit("close", 0, null);
    });
    expect(result.token).toMatch(/^[0-9a-f]{64}$/);
    expect(result.written).toContain(
      "run 1: performance none, accessibility none, Total Blocking Time none, server response time none, Largest Contentful Paint none",
    );
    expect(result.written).not.toContain(result.token);
    expect(JSON.stringify(result.problems)).not.toContain(result.token);
  });

  it("fails on the scores itself when Lighthouse CI passes (its assertions matching no address)", async () => {
    const result = await step((child, _env, dir) => {
      goodReports(dir, undefined, 0.62);
      child.emit("close", 0, null);
    });
    expect(result.problems).toEqual(
      expectedPages(root, lesson).map(
        ({ url }) => `${url}: performance 0.62, 0.62: the best run, 0.62, is under 0.9`,
      ),
    );
  });

  it("fails when Lighthouse CI exits 1, even with good reports", async () => {
    const result = await step((child, _env, dir) => {
      goodReports(dir);
      child.emit("close", 1, null);
    });
    expect(result.problems).toEqual(["Lighthouse CI ended with 1"]);
    expect(removed(result.statements)).toBe(2);
  });

  it("fails, and still removes the session, when Lighthouse CI cannot be started", async () => {
    const result = await step((child) => {
      child.emit("error", Object.assign(new Error("spawn pnpm ENOENT"), { code: "ENOENT" }));
    });
    expect(result.problems).toEqual([
      "Lighthouse CI did not start: spawn pnpm ENOENT",
      ...expectedPages(root, lesson).map(({ url }) => `${url}: 0 reports, not 2`),
    ]);
    expect(removed(result.statements)).toBe(2);
  });

  it("fails when the token is in the output or a report file", async () => {
    const result = await step((child, env, dir) => {
      goodReports(dir);
      child.stderr.write(`cookie ${env[TOKEN_VARIABLE]}\n`);
      writeFileSync(path.join(dir, REPORTS, "flags.json"), String(env[TOKEN_VARIABLE]));
      child.emit("close", 0, null);
    });
    expect(result.problems).toEqual([
      "the session token was in Lighthouse CI's output",
      "the session token is in flags.json",
    ]);
    expect(result.written).toBe(`cookie [session token]\n${scores(0.99)}`);
    expect(result.written).not.toContain(result.token);
  });

  it("fails when stopped by a signal: SIGINT to the whole group, SIGKILL later, then removes the session", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const result = await step((child, _env, _dir, signals) => {
        signals.emit("SIGTERM", "SIGTERM");
        child.emit("close", 130, null);
      });
      expect(result.problems[0]).toBe("stopped by SIGTERM");
      expect(result.problems).toContain("Lighthouse CI ended with 130");
      expect(result.stops).toEqual(["SIGINT"]);
      vi.advanceTimersByTime(10_000);
      expect(result.stops).toEqual(["SIGINT", "SIGKILL"]);
      expect(removed(result.statements)).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a signal before Lighthouse CI starts: it never starts, and the session is still removed", async () => {
    const result = await step(
      () => {
        throw new Error("must not start");
      },
      { whileChecking: (signals) => signals.emit("SIGTERM", "SIGTERM") },
    );
    expect(result.problems).toEqual(["stopped by SIGTERM"]);
    expect(result.envs).toEqual([]);
    expect(removed(result.statements)).toBe(2);
  });

  it("a token in the step's own messages is replaced, and fails the step", async () => {
    const result = await step(() => undefined, { spawnThrows: "spawn failed for TOKEN here" });
    expect(result.token).toMatch(/^[0-9a-f]{64}$/);
    expect(result.problems).toEqual([
      "the run failed: spawn failed for [session token] here",
      "the session token was in the step's own messages",
    ]);
    expect(JSON.stringify(result.problems)).not.toContain(result.token);
    expect(removed(result.statements)).toBe(2);
    // Without the token the messages pass unchanged.
    expect(redact(["a", "b"], "s3cr3t")).toEqual(["a", "b"]);
    expect(redact(["x s3cr3t"], "")).toEqual(["x s3cr3t"]);
  });

  it("exits 0 only when nothing at all was found, a clean-up problem included", () => {
    const printed: string[] = [];
    const write = {
      out: (t: string) => void printed.push(`out:${t}`),
      err: (t: string) => void printed.push(`err:${t}`),
    };
    expect(finish([], write)).toBe(0);
    expect(finish(["clean-up: the session row was gone before the clean-up"], write)).toBe(1);
    expect(finish(["stopped by SIGINT", "x"], write)).toBe(1);
    expect(printed).toEqual([
      "out:Lighthouse ran signed in on the lesson and path pages; the session is removed.\n",
      "err:Lighthouse on the lesson and path pages failed:\nclean-up: the session row was gone before the clean-up\n",
      "err:Lighthouse on the lesson and path pages failed:\nstopped by SIGINT\nx\n",
    ]);
  });

  it("refuses a taken port before making a session or starting anything", async () => {
    const result = await step(
      () => {
        throw new Error("must not start");
      },
      { taken: true },
    );
    expect(result.problems).toEqual([
      "port 3000 is in use: stop what listens there; the step starts its own server",
    ]);
    expect(result.statements).toEqual([]);
    expect(result.envs).toEqual([]);
  });

  it("judges only this run's reports: older ones are cleared first, and a stale one fails", async () => {
    const dir = workspace();
    try {
      // A good earlier run's reports, and the public pages' report folder left in place.
      goodReports(dir);
      mkdirSync(path.join(dir, REPORTS, "lesson-reports"));
      mkdirSync(path.join(dir, REPORTS, "reports"));
      // Lighthouse CI runs but writes nothing (as `healthcheck` instead of `autorun` would).
      const nothing = await step((child) => child.emit("close", 0, null), { dir });
      expect(nothing.problems).toEqual(
        expectedPages(dir, lesson).map(({ url }) => `${url}: 0 reports, not 2`),
      );
      expect(readdirSync(path.join(dir, REPORTS)).sort()).toEqual(["reports"]);
      // Reports written with an earlier time (a copy from another run) are refused.
      const stale = await step(
        (child, _env, at) => {
          goodReports(at, "2026-12-01T10:00:00.000Z");
          child.emit("close", 0, null);
        },
        { dir },
      );
      expect(stale.problems).toHaveLength(2 * expectedPages(dir, lesson).length);
      expect(stale.problems[0]).toMatch(/a report from before this run/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reads the lhr-*.json reports of a folder, and none of a missing one", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "lh0-reports-"));
    try {
      writeFileSync(path.join(dir, "lhr-1.json"), '{"requestedUrl":"a"}');
      writeFileSync(path.join(dir, "lhr-1.html"), "<p>");
      writeFileSync(path.join(dir, "assertion-results.json"), "[]");
      expect(readReports(dir)).toEqual([{ requestedUrl: "a" }]);
      expect(readReports(path.join(dir, "missing"))).toEqual([]);
      clearReports(dir);
      expect(readdirSync(dir)).toEqual(["assertion-results.json"]);
      clearReports(path.join(dir, "missing"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
