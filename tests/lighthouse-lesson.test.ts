import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkTestDatabase, type Db, testDatabaseUrl } from "../e2e/database";
import {
  auditProblems,
  CONFIG,
  createSession,
  expectedPages,
  filesHolding,
  guardOutput,
  LHCI,
  lessonLighthouse,
  MIN_SCORE,
  readReports,
  clearReports,
  REPORTS,
  type Child,
  type Deps,
  removeSession,
  SESSION_DATABASE,
  TITLE_AUDIT,
  TOKEN_VARIABLE,
  TRACK,
  withSession,
} from "../scripts/ci/lighthouse-session";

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

afterEach(() => {
  vi.unstubAllEnvs();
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

describe("the session the lesson page is audited with", () => {
  it("is made only in a database named _test or _ci, by address and once connected", async () => {
    for (const name of ["career_coach_dev", "career_coach", "postgres", "x_test_old"]) {
      const url = `postgresql://u:hunter2@localhost:5432/${name}`;
      expect(() => testDatabaseUrl(url, SESSION_DATABASE), name).toThrow(SESSION_DATABASE.refusal);
      await expect(checkTestDatabase(recordingDb(name).db, SESSION_DATABASE)).rejects.toThrow(
        SESSION_DATABASE.refusal,
      );
    }
    for (const name of ["career_coach_ci", "career_coach_lh0_test"]) {
      expect(testDatabaseUrl(`postgresql://u@localhost:5432/${name}`, SESSION_DATABASE)).toContain(
        name,
      );
    }
  });

  it("is one statement: an e2e learner, enrolled for Course 1, with a session of an hour", async () => {
    const { db, statements } = recordingDb();
    const session = await createSession(db);
    expect(statements).toHaveLength(1);
    const [{ text, values }] = statements as [{ text: string; values: unknown[] }];
    expect(text).toMatch(
      /INSERT INTO users[\s\S]*INSERT INTO enrollments[\s\S]*INSERT INTO sessions/,
    );
    expect(text).toContain("interval '1 hour'");
    expect(session.token).toMatch(/^[0-9a-f]{64}$/);
    expect(values).toEqual([
      session.userId,
      expect.stringMatching(/^e2e-[a-z0-9]+-lesson@example\.test$/),
      TRACK,
      session.token,
    ]);
    // Two sessions never share a token or a learner.
    const other = await createSession(db);
    expect(other.token).not.toBe(session.token);
    expect(other.userId).not.toBe(session.userId);
  });

  it("is removed, with its learner, by the token it was made with", async () => {
    const { db, statements } = recordingDb();
    await removeSession(db, { userId: "e2e-lighthouse-x", token: "t" });
    expect(statements).toEqual([
      { text: "DELETE FROM sessions WHERE session_token = $1", values: ["t"] },
      { text: "DELETE FROM users WHERE id = $1", values: ["e2e-lighthouse-x"] },
    ]);
  });

  it("removes the learner even when the session row is gone or its delete fails", async () => {
    for (const sessions of [
      async () => ({ rows: [], rowCount: 0 }),
      async () => {
        throw new Error("connection lost");
      },
    ]) {
      const users: unknown[] = [];
      const db = {
        query: async (text: string, values: unknown[]) =>
          text.startsWith("DELETE FROM sessions") ? sessions() : users.push(values),
      } as unknown as Db;
      await expect(removeSession(db, { userId: "u", token: "t" })).rejects.toThrow(
        /gone before the clean-up|connection lost/,
      );
      expect(users).toEqual([["u"]]);
    }
  });

  // Each way the run can end: a pass, a failed audit, the run itself throwing.
  for (const [ending, run, found] of [
    ["passes", async () => [], []],
    ["finds problems", async () => ["a score under 90"], ["a score under 90"]],
    [
      "throws",
      async () => {
        throw new Error("Lighthouse CI could not start");
      },
      ["the run failed: Lighthouse CI could not start"],
    ],
  ] as const) {
    it(`is removed when the run ${ending}, and nothing prints the token`, async () => {
      const { db, statements } = recordingDb();
      const opened: string[] = [];
      const open = async <T>(action: (db: Db) => Promise<T>) => {
        opened.push("open");
        return action(db);
      };
      const printed = [
        vi.spyOn(process.stdout, "write"),
        vi.spyOn(process.stderr, "write"),
        vi.spyOn(console, "log"),
        vi.spyOn(console, "error"),
      ];
      let given = "";
      const result = await withSession(open, async (token) => {
        given = token;
        return run();
      });
      expect(result).toEqual(found);
      expect(opened).toEqual(["open", "open"]);
      expect(statements.map(({ text }) => text.trim().split(/\s+/)[0])).toEqual([
        "WITH",
        "DELETE",
        "DELETE",
      ]);
      expect(statements[1]!.values).toEqual([given]);
      for (const spy of printed) {
        expect(JSON.stringify(spy.mock.calls)).not.toContain(given);
      }
    });
  }

  it("a failed clean-up is added after what the run found, never in its place", async () => {
    let calls = 0;
    const open = async <T>(action: (db: Db) => Promise<T>) => {
      calls += 1;
      if (calls === 2) throw new Error("the database went away");
      return action(recordingDb().db);
    };
    expect(await withSession(open, async () => ["the audited page was sign-in"])).toEqual([
      "the audited page was sign-in",
      "clean-up: the database went away",
    ]);
  });

  it("is not run, and nothing is removed, when the session cannot be made", async () => {
    const run = vi.fn(async () => []);
    const open = async () => {
      throw new Error("refused");
    };
    await expect(withSession(open, run)).rejects.toThrow("refused");
    expect(run).not.toHaveBeenCalled();
  });
});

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

  it("the lesson's address and title, in English and in Russian, from the course files", () => {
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
    ]);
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

  it("fails on any run under 90 in performance or accessibility, whatever Lighthouse CI said", () => {
    const [en, ru] = expected as [(typeof expected)[0], (typeof expected)[0]];
    const slow: Parameters<typeof auditProblems>[0] = good();
    slow[0]!.categories = { performance: { score: 0.89 }, accessibility: { score: 1 } };
    slow[3]!.categories = { performance: { score: 0.9 }, accessibility: { score: null } };
    slow[2]!.categories = {};
    expect(auditProblems(slow, expected, SINCE)).toEqual([
      `${en.url}: performance 0.89, under 0.9`,
      `${ru.url}: performance missing, under 0.9`,
      `${ru.url}: accessibility missing, under 0.9`,
      `${ru.url}: accessibility missing, under 0.9`,
    ]);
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
    expect(auditProblems([], expected, SINCE)).toEqual([
      `${en.url}: 0 reports, not 2`,
      `${ru.url}: 0 reports, not 2`,
    ]);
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
    mkdirSync(path.join(dir, REPORTS));
    return dir;
  }

  /** Writes the four reports a good run leaves. */
  function goodReports(dir: string, at = "2026-12-02T10:05:00.000Z") {
    expectedPages(dir, lesson).forEach(({ url, title }, i) => {
      for (const run of [0, 1]) {
        writeFileSync(
          path.join(dir, REPORTS, `lhr-${i}${run}.json`),
          JSON.stringify({
            requestedUrl: url,
            finalDisplayedUrl: url,
            mainDocumentUrl: url,
            fetchTime: at,
            categories: { performance: { score: 0.99 }, accessibility: { score: 1 } },
            audits: { [TITLE_AUDIT]: { details: { title } } },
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
    expect(result.written).toBe("Done running autorun.\n");
    expect(removed(result.statements)).toBe(2);
    expect(result.signals.listenerCount("SIGINT")).toBe(0);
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
      `${expectedPages(root, lesson)[0]!.url}: 0 reports, not 2`,
      `${expectedPages(root, lesson)[1]!.url}: 0 reports, not 2`,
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
    expect(result.written).toBe("cookie [session token]\n");
    expect(result.written).not.toContain(result.token);
  });

  it("fails when stopped by a signal: stops the whole group, then SIGKILLs it, then removes the session", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const result = await step((child, _env, _dir, signals) => {
        signals.emit("SIGINT", "SIGINT");
        child.emit("close", null, "SIGTERM");
      });
      expect(result.problems[0]).toBe("stopped by SIGINT");
      expect(result.problems).toContain("Lighthouse CI ended with SIGTERM");
      expect(result.stops).toEqual(["SIGTERM"]);
      vi.advanceTimersByTime(10_000);
      expect(result.stops).toEqual(["SIGTERM", "SIGKILL"]);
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
      expect(stale.problems).toHaveLength(4);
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
