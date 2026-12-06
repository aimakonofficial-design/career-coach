import { afterEach, describe, expect, it, vi } from "vitest";

// The installed SDK (@sentry/core 11.14) decides what it collects by the `dataCollection`
// option of init(); left out, it collects request bodies (a server action's body is its
// input: a learner's code), cookies, headers, user info and query strings. It has no
// `sendDefaultPii`. These tests read the options each instrumentation file really passes.

type Options = Record<string, unknown>;

/** What is wrong with the options of a Sentry.init() call, in words; empty when nothing is. */
function privacyProblems(options: Options | undefined): string[] {
  if (!options) return ["Sentry.init was not called"];
  const problems: string[] = [];
  const data = options.dataCollection as Options | undefined;
  if (!data || typeof data !== "object") return ["no dataCollection: the SDK's defaults apply"];
  const off = (name: string) => {
    if (data[name] !== false) problems.push(`${name} must be false`);
  };
  if (!Array.isArray(data.httpBodies) || data.httpBodies.length !== 0) {
    problems.push("httpBodies must be [] (left out, every body is collected)");
  }
  off("cookies");
  off("userInfo");
  off("stackFrameVariables");
  off("urlQueryParams");
  off("databaseQueryData");
  off("queues");
  // Headers: not at all, or an explicit allow-list for each direction.
  const allowList = (value: unknown) =>
    value === false ||
    (typeof value === "object" &&
      value !== null &&
      Object.keys(value).join() === "allow" &&
      Array.isArray((value as { allow: unknown }).allow));
  const headers = data.httpHeaders as Options | boolean | undefined;
  const both =
    typeof headers === "object" &&
    headers !== null &&
    ("request" in headers || "response" in headers)
      ? [headers.request, headers.response]
      : [headers, headers];
  if (!both.every(allowList)) problems.push("httpHeaders must be false or an allow-list");
  for (const group of ["genAI", "mcp"]) {
    const value = data[group] as Options | undefined;
    if (value?.inputs !== false || value?.outputs !== false) {
      problems.push(`${group} inputs and outputs must be false`);
    }
  }
  const graph = data.graphQL as Options | undefined;
  if (graph?.document !== false || graph?.variables !== false) {
    problems.push("graphQL document and variables must be false");
  }
  // Other ways to send what a learner typed or who they are.
  for (const name of [
    "sendDefaultPii",
    "includeLocalVariables",
    "replaysSessionSampleRate",
    "replaysOnErrorSampleRate",
    "integrations",
    "attachRpcInput",
    "maxRequestBodySize",
    // No traces: a span carries the request's path with its query string in attributes
    // that dataCollection does not cover (tests/sentry-output.test.ts).
    "tracesSampleRate",
    "tracesSampler",
    "enableLogs",
  ]) {
    if (options[name] !== undefined) problems.push(`${name} must not be set`);
  }
  // Every error event passes the scrubber, and no trace header goes to another service.
  if (typeof options.beforeSend !== "function") problems.push("beforeSend must be the scrubber");
  const targets = options.tracePropagationTargets;
  if (!Array.isArray(targets) || targets.length !== 0) {
    problems.push("tracePropagationTargets must be []");
  }
  return problems;
}

const init = vi.fn((...[]: [Options]) => undefined);

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
  init.mockClear();
});

/** Imports an instrumentation file with a DSN set and returns what it passed to init(). */
async function initOptions(file: "instrumentation" | "instrumentation-client", runtime = "nodejs") {
  vi.resetModules();
  vi.doMock("@sentry/nextjs", () => ({
    init,
    captureRequestError: vi.fn(),
    captureRouterTransitionStart: vi.fn(),
  }));
  for (const [name, value] of Object.entries({
    DATABASE_URL: "postgresql://x",
    APP_ENV: "test",
    APP_ORIGIN: "",
    AUTH_URL: "",
    FEATURE_FLAGS: "",
    TEST_NOW: "",
    CONTENT_DIR: "",
    PORT: "",
    NEXT_RUNTIME: runtime,
    SENTRY_DSN: "https://key@sentry.example.test/1",
    NEXT_PUBLIC_SENTRY_DSN: "https://key@sentry.example.test/1",
  })) {
    vi.stubEnv(name, value);
  }
  // The server's file calls init() in register(); the browser's once the page has loaded
  // (it loads the SDK after the load event: tests/sentry-client.test.ts).
  if (file === "instrumentation") await (await import("../src/instrumentation")).register();
  else {
    const page = Object.assign(new EventTarget(), {
      document: { readyState: "complete" },
      setTimeout: (run: () => void) => setTimeout(run, 0),
    });
    vi.stubGlobal("window", page);
    await import("../src/instrumentation-client");
    await vi.waitFor(() => expect(init).toHaveBeenCalled());
  }
  expect(init).toHaveBeenCalledTimes(1);
  return init.mock.calls[0]![0];
}

describe("learner code and action input never go to Sentry", () => {
  it("the server's Sentry.init collects no bodies, cookies, headers, user info or variables", async () => {
    expect(privacyProblems(await initOptions("instrumentation"))).toEqual([]);
  });

  it("the edge runtime's Sentry.init (the same file) collects none either", async () => {
    expect(privacyProblems(await initOptions("instrumentation", "edge"))).toEqual([]);
  });

  it("the browser's Sentry.init collects none either", async () => {
    expect(privacyProblems(await initOptions("instrumentation-client"))).toEqual([]);
  });

  it("no other file in the repository calls Sentry.init", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const path = await import("node:path");
    const root = path.resolve(import.meta.dirname, "..");
    // A call with options, in any spelling: Sentry.init({ … }) or init(options).
    const call = /\binit\s*\(\s*[{\w]/;
    const skip =
      /^(node_modules|\.next|\.content.*|\.git|coverage|generated|playwright-report|test-results)$/;
    const files = (dir: string): string[] =>
      readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
        const name = path.posix.join(dir, entry.name);
        // public/pyodide holds Pyodide's own files, copied from node_modules and
        // git-ignored: that one folder, by its path. scripts/pyodide is ours and is read.
        if (entry.isDirectory()) {
          return skip.test(entry.name) || name === "public/pyodide" ? [] : files(name);
        }
        return /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(name) && !/\.test\.ts$/.test(name)
          ? [name]
          : [];
      });
    const all = files("");
    expect(all.length).toBeGreaterThan(80);
    expect(all).toContain("scripts/pyodide/copy-assets.ts");
    expect(all).toContain("src/runner/worker-source.ts");
    expect(all.filter((name) => name.startsWith("public/pyodide/"))).toEqual([]);
    const calling = all.filter((name) => call.test(readFileSync(path.join(root, name), "utf8")));
    expect(calling).toEqual(["src/instrumentation-client.ts", "src/instrumentation.ts"]);
    expect(call.test("Sentry.init({ dsn });")).toBe(true);
    expect(call.test("init(options)")).toBe(true);
    expect(call.test("// every Sentry.init() passes this")).toBe(false);
  });

  it("the check itself: the SDK's defaults, and each permissive setting, are found", () => {
    const strict = {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
    };
    const rest = { beforeSend: (event: unknown) => event, tracePropagationTargets: [] };
    const problems = (dataCollection: unknown, more: Options = {}) =>
      privacyProblems({ dsn: "x", dataCollection, ...rest, ...more });
    expect(problems(strict)).toEqual([]);
    expect(problems({ ...strict, httpHeaders: { allow: ["user-agent"] } })).toEqual([]);
    expect(
      problems({ ...strict, httpHeaders: { request: { allow: [] }, response: false } }),
    ).toEqual([]);

    expect(privacyProblems(undefined)).toEqual(["Sentry.init was not called"]);
    expect(privacyProblems({ dsn: "x" })).toEqual(["no dataCollection: the SDK's defaults apply"]);
    // An empty object means the defaults: everything below is collected.
    expect(problems({})).toHaveLength(11);
    const permissive: [Options, RegExp][] = [
      [{ httpBodies: undefined }, /httpBodies/],
      [{ httpBodies: ["incomingRequest"] }, /httpBodies/],
      [{ cookies: true }, /cookies/],
      [{ cookies: { deny: ["session"] } }, /cookies/],
      [{ userInfo: undefined }, /userInfo/],
      [{ stackFrameVariables: { allow: ["code"] } }, /stackFrameVariables/],
      [{ urlQueryParams: true }, /urlQueryParams/],
      [{ databaseQueryData: undefined }, /databaseQueryData/],
      [{ queues: true }, /queues/],
      [{ httpHeaders: true }, /httpHeaders/],
      [{ httpHeaders: undefined }, /httpHeaders/],
      [{ httpHeaders: { deny: ["cookie"] } }, /httpHeaders/],
      [{ httpHeaders: { request: false } }, /httpHeaders/],
      [{ httpHeaders: { request: false, response: true } }, /httpHeaders/],
      [{ genAI: { inputs: false } }, /genAI/],
      [{ mcp: undefined }, /mcp/],
      [{ graphQL: { document: false, variables: true } }, /graphQL/],
    ];
    for (const [change, problem] of permissive) {
      const found = problems({ ...strict, ...change });
      expect(found, JSON.stringify(change)).toHaveLength(1);
      expect(found[0]).toMatch(problem);
    }
    for (const more of [
      { sendDefaultPii: true },
      { includeLocalVariables: true },
      { replaysOnErrorSampleRate: 1 },
      { replaysSessionSampleRate: 0.1 },
      { integrations: [] },
      { attachRpcInput: true },
      { maxRequestBodySize: "always" },
      { tracesSampleRate: 0.1 },
      { tracesSampleRate: 0 },
      { tracesSampler: () => 1 },
      { enableLogs: true },
      { beforeSend: undefined },
      { tracePropagationTargets: undefined },
      { tracePropagationTargets: ["localhost"] },
    ]) {
      expect(problems(strict, more), JSON.stringify(more)).toHaveLength(1);
    }
  });
});
