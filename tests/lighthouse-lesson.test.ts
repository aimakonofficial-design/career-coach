import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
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
  REPORTS,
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
      expect(() => testDatabaseUrl(SESSION_DATABASE, url), name).toThrow(SESSION_DATABASE.refusal);
      await expect(checkTestDatabase(recordingDb(name).db, SESSION_DATABASE)).rejects.toThrow(
        SESSION_DATABASE.refusal,
      );
    }
    for (const name of ["career_coach_ci", "career_coach_lh0_test"]) {
      expect(testDatabaseUrl(SESSION_DATABASE, `postgresql://u@localhost:5432/${name}`)).toContain(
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
    const none = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as Db;
    await expect(removeSession(none, { userId: "u", token: "t" })).rejects.toThrow(/not there/);
  });

  // Each way the run can end: a pass, a failed audit, Lighthouse itself throwing.
  for (const [ending, run] of [
    ["passes", async () => []],
    ["finds problems", async () => ["a score under 90"]],
    [
      "throws",
      async () => {
        throw new Error("Lighthouse CI could not start");
      },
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
      const result = withSession(open, async (token) => {
        given = token;
        return run();
      });
      if (ending === "throws") await expect(result).rejects.toThrow("could not start");
      else await expect(result).resolves.toEqual(await run());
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

  it("reaches the browser only as the session cookie, from the environment", async () => {
    const script = createRequire(import.meta.url)(
      path.join(root, lesson.ci.collect.puppeteerScript),
    ) as (browser: unknown, context: { url: string }) => Promise<void>;
    const cookies: unknown[] = [];
    const browser = { setCookie: async (...set: unknown[]) => void cookies.push(...set) };
    const url = lesson.ci.collect.url[0]!;
    vi.stubEnv(TOKEN_VARIABLE, "");
    await expect(script(browser, { url })).rejects.toThrow(/No session/);
    vi.stubEnv(TOKEN_VARIABLE, "s3cr3t");
    await script(browser, { url });
    expect(cookies).toEqual([
      {
        name: "authjs.session-token",
        value: "s3cr3t",
        url: "http://localhost:3000",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
  });
});

describe("which page was audited", () => {
  const expected = expectedPages(root, lesson);
  const report = (url: string, title: string) => ({
    requestedUrl: url,
    finalDisplayedUrl: url,
    mainDocumentUrl: url,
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
    expect(auditProblems(good(), expected)).toEqual([]);
    // A title as the server escapes it, in both runs.
    const url = expected[0]!.url;
    const title = `"Rock" & 'roll' <1> · ü`;
    const sent = "&quot;Rock&quot; &amp; &#x27;roll&#39; &lt;1&gt; · ü";
    const page = { url, title, runs: 2 };
    expect(auditProblems([report(url, sent), report(url, sent)], [page])).toEqual([]);
    expect(auditProblems([report(url, sent), report(url, title)], [page])).toEqual([]);
    const upper = "&QUOT;Rock&#X22; &AMP; &#X27;roll&#0039; &LT;1&GT; · &#252;";
    expect(auditProblems([report(url, upper), report(url, upper)], [page])).toEqual([]);
    // Anything else stays as it was sent, and so does not match.
    expect(auditProblems([report(url, "&nbsp;"), report(url, "&#x110000;")], [page])).toEqual([
      `${url}: the page's title was "&nbsp;"`,
      `${url}: the page's title was "&#x110000;"`,
    ]);
    expect(auditProblems([report(url, "&quot;Rock&quot;"), report(url, sent)], [page])).toEqual([
      `${url}: the page's title was "\\"Rock\\""`,
    ]);
  });

  it("fails when the page audited was sign-in, another lesson, or had another title", () => {
    const [en] = expected as [(typeof expected)[0]];
    const signIn = good();
    signIn[0]!.finalDisplayedUrl = "http://localhost:3000/en/sign-in";
    signIn[0]!.mainDocumentUrl = "http://localhost:3000/en/sign-in";
    expect(auditProblems(signIn, expected)).toEqual([
      `${en.url}: the audited page was http://localhost:3000/en/sign-in`,
      `${en.url}: the audited page was http://localhost:3000/en/sign-in`,
    ]);

    const notFound = good();
    notFound[1]!.audits[TITLE_AUDIT]!.details.title = "Page not found";
    expect(auditProblems(notFound, expected)).toEqual([
      `${en.url}: the page's title was "Page not found"`,
    ]);

    const noTitle: Parameters<typeof auditProblems>[0] = good();
    noTitle[0]!.audits = {};
    expect(auditProblems(noTitle, expected)).toEqual([`${en.url}: the page's title was null`]);
  });

  it("fails when a run is missing, errored, or audited an address not asked for", () => {
    const [en, ru] = expected as [(typeof expected)[0], (typeof expected)[0]];
    expect(auditProblems(good().slice(1), expected)).toEqual([`${en.url}: 1 reports, not 2`]);
    expect(auditProblems([], expected)).toEqual([
      `${en.url}: 0 reports, not 2`,
      `${ru.url}: 0 reports, not 2`,
    ]);
    const errored = good();
    Object.assign(errored[2]!, { runtimeError: { code: "ERRORED_DOCUMENT_REQUEST" } });
    expect(auditProblems(errored, expected)).toEqual([
      `${ru.url}: Lighthouse error ERRORED_DOCUMENT_REQUEST`,
    ]);
    const extra = [...good(), report("http://localhost:3000/en/sign-in", "Sign in")];
    expect(auditProblems(extra, expected)).toEqual([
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
    expect(lesson.ci.assert).toEqual(publicPages.ci.assert);
    expect(lesson.ci.assert.assertions).toEqual({
      "categories:performance": ["error", { minScore: 0.9 }],
      "categories:accessibility": ["error", { minScore: 0.9 }],
    });
  });

  it("audits like the public pages' run: the same server, form factor and number of runs", () => {
    const [own, theirs] = [lesson.ci.collect, publicPages.ci.collect];
    expect(own.startServerCommand).toBe(theirs.startServerCommand);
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
