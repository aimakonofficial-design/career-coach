import { describe, expect, it } from "vitest";
import {
  parseWorkerMessage,
  PROBE_URL,
  PYODIDE_BASE,
  PYODIDE_PACKAGES_BASE,
  WORKER_URL,
} from "../src/runner/protocol";
import { WORKER_SOURCE } from "../src/runner/worker-source";

// The worker's text, run here with stand-ins for what a worker has: fetch, import() and
// Pyodide. What a browser does with it under the policy is e2e/runner.spec.ts's to show;
// this shows the order of its own steps and that nothing runs unless they all passed.

type Posted = Record<string, unknown>;
type Fetch = (input: unknown, init?: RequestInit) => Promise<Response>;
const LOCK = `${PYODIDE_BASE}pyodide-lock.json`;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
async function settle() {
  for (let i = 0; i < 20; i++) await tick();
}

function world(
  options: {
    fetch?: Fetch;
    wasm?: boolean;
    load?: (config: unknown) => Promise<unknown>;
    reports?: string;
    probe?: (...args: unknown[]) => Promise<unknown>;
    emits?: unknown[][];
  } = {},
) {
  const posted: Posted[] = [];
  const requests: string[] = [];
  const jobs: string[] = [];
  const imports: string[] = [];
  /** What the worker hands loadPyodide and loadPackagesFromImports (W1). */
  const given: unknown[] = [];
  let harness: string | null = null;
  const listeners: Record<string, (event: { blockedURI: string }) => void> = {};
  /** The policy in force: Pyodide's files answer; anything else is refused, and reported. */
  const policed: Fetch = (input, init) => {
    if (String(input).startsWith(PYODIDE_BASE)) {
      return Promise.resolve(
        new Response(init?.method === "HEAD" ? null : "wasm", { status: 200 }),
      );
    }
    return Promise.reject(new TypeError("Failed to fetch"));
  };
  const fetch: Fetch = (input, init) => {
    requests.push(`${init?.method ?? "GET"} ${String(input)}`);
    const answer = (options.fetch ?? policed)(input, init);
    // A browser reports a request its policy refused, a moment after the request fails.
    const blockedURI = options.reports ?? `http://localhost:3000${String(input)}`;
    const report = () => setTimeout(() => listeners.securitypolicyviolation?.({ blockedURI }), 0);
    if (!String(input).startsWith(PYODIDE_BASE)) answer.catch(report);
    return answer;
  };
  const pyodide = {
    version: "0.0.0-test",
    runPython: (code: string) => void (harness = code),
    globals: {
      get: (name: string) => (job: string, emit?: unknown) => {
        jobs.push(`${name} ${job}`);
        // As the harness does in stream mode: output goes out through the second argument.
        if (typeof emit === "function") for (const piece of options.emits ?? []) emit(...piece);
        return JSON.stringify({ stdout: "x".repeat(250_000), stderr: "", error: null });
      },
    },
    loadPackagesFromImports: (_code: string, settings: unknown) => {
      given.push(settings);
      return Promise.resolve();
    },
  };
  const self: Record<string, unknown> = {
    // A worker's own address, as a browser gives it.
    location: new URL(`http://localhost:3000${WORKER_URL}`),
    fetch,
    postMessage: (m: Posted) => posted.push(m),
    addEventListener: (type: string, listener: (event: { blockedURI: string }) => void) =>
      (listeners[type] = listener),
  };
  const load =
    options.load ??
    (async (config: unknown) => {
      given.push(config);
      // As Pyodide does: through the global fetch, whatever it is at that moment.
      const response = await (self.fetch as Fetch)(`${PYODIDE_BASE}pyodide.asm.wasm`);
      await response.arrayBuffer();
      return pyodide;
    });
  const probe = options.probe ?? (() => Promise.resolve(["reached", "refused"]));
  const dynamicImport = (address: string) => {
    imports.push(address);
    return Promise.resolve(address === PROBE_URL ? { probe } : { loadPyodide: load });
  };
  // `import(` is syntax and cannot be handed in: both calls are renamed for this test.
  const text = WORKER_SOURCE.replaceAll("await import(", "await __import(");
  expect(text.match(/__import\(/g)).toHaveLength(2);
  new Function("self", "__import", "WebAssembly", text)(
    self,
    dynamicImport,
    options.wasm === false ? undefined : {},
  );
  const send = (data: unknown) => (self.onmessage as (event: { data: unknown }) => void)({ data });
  return { posted, requests, jobs, imports, given, send, self, harness: () => harness };
}

const types = (posted: Posted[]) => posted.map((message) => message.step ?? message.type);
const init = { type: "init", harness: "HARNESS" };
const parts = [{ name: "program", code: "print(1)", mode: "run" }];

describe("the worker's self-test", () => {
  it("control, the refused request, control again, in that order, and only then Pyodide", async () => {
    const w = world();
    w.send(init);
    await settle();
    expect(w.requests.slice(0, 3)).toEqual([`HEAD ${LOCK}`, "GET /api/health", `HEAD ${LOCK}`]);
    expect(types(w.posted).filter((type) => type !== "progress")).toEqual([
      "control",
      "refused",
      "control-again",
      "ready",
    ]);
    expect(w.imports).toEqual([`${PYODIDE_BASE}pyodide.mjs`]);
    expect(w.harness()).toBe("HARNESS");
    // Every message it sent is one the page accepts.
    for (const message of w.posted) expect(parseWorkerMessage(message)).toEqual(message);
  });

  it("a request that is answered means the policy is not in force: unsafe, and nothing is loaded or run", async () => {
    const w = world({ fetch: () => Promise.resolve(new Response("{}", { status: 200 })) });
    w.send(init);
    await settle();
    expect(types(w.posted)).toEqual(["control", "unsafe"]);
    w.send({ type: "run", id: 1, parts });
    await settle();
    expect(w.imports).toEqual([]);
    expect(w.jobs).toEqual([]);
    expect(types(w.posted)).toEqual(["control", "unsafe"]);
  });

  it("no control, no verdict: a dead network is 'failed', never 'unsafe', and never a pass", async () => {
    const w = world({ fetch: () => Promise.reject(new TypeError("offline")) });
    w.send(init);
    await settle();
    expect(types(w.posted)).toEqual(["failed"]);
    expect(w.requests).toEqual([`HEAD ${LOCK}`]);
    expect(w.imports).toEqual([]);

    // A missing file is not an answer either.
    const missing = world({ fetch: () => Promise.resolve(new Response(null, { status: 404 })) });
    missing.send(init);
    await settle();
    expect(types(missing.posted)).toEqual(["failed"]);
  });

  it("a connection that drops after the first control cannot pass as a refusal", async () => {
    let calls = 0;
    const w = world({
      fetch: () =>
        ++calls === 1
          ? Promise.resolve(new Response(null, { status: 200 }))
          : Promise.reject(new TypeError("offline")),
    });
    w.send(init);
    await settle();
    expect(types(w.posted)).toEqual(["control", "refused", "failed"]);
    expect(w.imports).toEqual([]);
    w.send({ type: "run", id: 1, parts });
    await settle();
    expect(w.jobs).toEqual([]);
  });

  it("a refusal the browser did not report as the policy's is not believed: unsafe", async () => {
    // The request failed, and the controls answered, but no violation of /api/health was
    // reported: something other than the policy stopped it (an extension, a proxy).
    for (const reports of ["http://localhost:3000/other", ""]) {
      const w = world({ reports });
      w.send(init);
      await settle();
      // It waits two seconds for the report before it decides.
      expect(types(w.posted), reports).toEqual(["control", "refused"]);
      await new Promise((resolve) => setTimeout(resolve, 2100));
      expect(types(w.posted), reports).toEqual(["control", "refused", "unsafe"]);
      expect(w.imports).toEqual([]);
      w.send({ type: "run", id: 1, parts });
      await settle();
      expect(w.jobs).toEqual([]);
    }
  });

  it("without WebAssembly it says unsupported before any request", async () => {
    const w = world({ wasm: false });
    w.send(init);
    await settle();
    expect(w.posted).toEqual([{ type: "unsupported" }]);
    expect(w.requests).toEqual([]);
  });
});

describe("the worker's messages", () => {
  it("reports the bytes Pyodide downloads, rising, and puts fetch back afterwards", async () => {
    const body = new Uint8Array(1_000_000);
    const w = world({
      fetch: (input) => {
        if (String(input) === LOCK) return Promise.resolve(new Response(null, { status: 200 }));
        if (!String(input).startsWith(PYODIDE_BASE))
          return Promise.reject(new TypeError("refused"));
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            for (let at = 0; at < body.length; at += 100_000) {
              controller.enqueue(body.subarray(at, at + 100_000));
            }
            controller.close();
          },
        });
        return Promise.resolve(
          new Response(stream, { headers: { "Content-Type": "application/wasm" } }),
        );
      },
    });
    const before = w.self.fetch;
    w.send(init);
    await settle();
    const progress = w.posted.filter((m) => m.type === "progress").map((m) => m.loaded);
    expect(progress).toEqual([300_000, 600_000, 900_000]);
    expect(types(w.posted).at(-1)).toBe("ready");
    expect(w.self.fetch).not.toBe(before); // bound, but the counting one is gone:
    w.posted.length = 0;
    await (w.self.fetch as Fetch)(`${PYODIDE_BASE}pyodide.asm.wasm`).then((r) => r.arrayBuffer());
    expect(w.posted).toEqual([]);
  });

  it("loads packages from their folder, as an absolute address, with the integrity check on (W1)", async () => {
    const w = world();
    w.send(init);
    await settle();
    w.send({ type: "run", id: 1, parts });
    await settle();
    const [config, packages] = w.given as [Record<string, unknown>, Record<string, unknown>];
    expect(config.indexURL).toBe(PYODIDE_BASE);
    expect(config.packageBaseUrl).toBe(`http://localhost:3000${PYODIDE_PACKAGES_BASE}`);
    expect(Object.keys(config).sort()).toEqual(["indexURL", "packageBaseUrl", "stderr", "stdout"]);
    expect(packages.checkIntegrity).toBe(true);
    expect(Object.keys(packages).sort()).toEqual([
      "checkIntegrity",
      "errorCallback",
      "messageCallback",
    ]);
  });

  it("builds the job from the parts alone, and cuts what the program printed", async () => {
    const w = world();
    w.send(init);
    await settle();
    w.send({
      type: "run",
      id: 7,
      parts: [{ name: "program", code: "print(1)", mode: "run", extra: "dropped" }],
      allowHostImports: true,
      job: { parts: [], allowHostImports: true },
    });
    await settle();
    expect(w.jobs).toEqual([`__run_job ${JSON.stringify({ parts, stream: true })}`]);
    const [loaded, result] = w.posted.slice(-2);
    expect(loaded).toEqual({ type: "loaded", id: 7 });
    expect(result).toMatchObject({ type: "result", id: 7 });
    expect((result?.result as { stdout: string }).stdout).toHaveLength(100_000);
    expect(parseWorkerMessage(result)?.type).toBe("result");
  });

  it("streams: what the harness hands its second argument is posted as output, between 'loaded' and the result", async () => {
    const w = world({
      emits: [
        ["stdout", "first\n", false],
        ["stderr", "warn\n", false],
        ["stdout", "x".repeat(10), true],
      ],
    });
    w.send(init);
    await settle();
    const from = w.posted.length;
    w.send({ type: "run", id: 5, parts });
    await settle();
    const posted = w.posted.slice(from);
    expect(posted.map((message) => message.type)).toEqual([
      "loaded",
      "output",
      "output",
      "output",
      "result",
    ]);
    expect(posted.slice(1, 4)).toEqual([
      { type: "output", id: 5, stream: "stdout", text: "first\n", cut: false },
      { type: "output", id: 5, stream: "stderr", text: "warn\n", cut: false },
      { type: "output", id: 5, stream: "stdout", text: "xxxxxxxxxx", cut: true },
    ]);
    // Each is a message the page accepts as it was sent.
    for (const message of posted) expect(parseWorkerMessage(message)?.type).toBe(message.type);
    for (const message of posted.slice(1, 4)) expect(parseWorkerMessage(message)).toEqual(message);
  });

  it("ignores what is not a message, a second init, and a run before it is ready", async () => {
    const w = world();
    for (const junk of [null, undefined, 7, "run", "probe", [], {}, { type: "run" }]) {
      w.send(junk);
    }
    w.send({ type: "init", harness: 7 });
    w.send({ type: "run", id: 1, parts });
    await settle();
    expect(w.posted).toEqual([]);
    expect(w.requests).toEqual([]);

    w.send(init);
    w.send({ type: "init", harness: "SECOND" });
    await settle();
    expect(w.harness()).toBe("HARNESS");
    expect(w.imports).toHaveLength(1);
    for (const bad of [
      { type: "run", id: "1", parts },
      { type: "run", id: -1, parts },
      { type: "run", id: 1.5, parts },
      { type: "run", id: 1, parts: "print(1)" },
      { type: "run", id: 1, job: { parts } },
    ]) {
      w.send(bad);
    }
    await settle();
    expect(w.jobs).toEqual([]);
  });

  it("whatever breaks, the page is told: a failed message, cut to 500 characters", async () => {
    const loading = world({ load: () => Promise.reject(new Error("L".repeat(900))) });
    loading.send(init);
    await settle();
    expect(loading.posted.at(-1)).toEqual({ type: "failed", message: "L".repeat(500) });
    // Fetch is put back even then.
    loading.posted.length = 0;
    await (loading.self.fetch as Fetch)(LOCK);
    expect(loading.posted).toEqual([]);

    const running = world();
    running.send(init);
    await settle();
    running.send({ type: "run", id: 2, parts: [null] });
    await settle();
    expect(running.posted.at(-1)?.type).toBe("failed");
    expect(running.jobs).toEqual([]);
  });
});

describe("the probe branch (plan 4.6: a probe never shares a worker with a program)", () => {
  it("probe as the first message imports only the probe script's fixed address and posts what it returns", async () => {
    const asked: unknown[][] = [];
    const w = world({
      probe: (...args) => {
        asked.push(args);
        return Promise.resolve(["reached", "refused", "absent"]);
      },
    });
    w.send({ type: "probe", code: "print(1)", address: "/api/health", harness: "HARNESS" });
    await settle();
    expect(w.imports).toEqual([PROBE_URL]);
    // Nothing from the message reaches the probe: it is called with nothing.
    expect(asked).toEqual([[]]);
    expect(w.posted).toEqual([{ type: "probe", results: ["reached", "refused", "absent"] }]);
    // No self-test, no Pyodide: the probe's own control is the first entry of its list.
    expect(w.requests).toEqual([]);
  });

  it("after a probe, init and run are refused: nothing is loaded and no code runs", async () => {
    const w = world();
    w.send({ type: "probe" });
    await settle();
    w.send(init);
    w.send({ type: "run", id: 1, parts });
    w.send({ type: "probe" });
    await settle();
    expect(w.imports).toEqual([PROBE_URL]);
    expect(w.harness()).toBeNull();
    expect(w.jobs).toEqual([]);
    expect(w.requests).toEqual([]);
    expect(w.posted).toHaveLength(1);
  });

  it("after init, probe is refused: the probe script is never imported beside a program", async () => {
    const w = world();
    w.send(init);
    await settle();
    const before = w.posted.length;
    w.send({ type: "probe" });
    await settle();
    expect(w.imports).toEqual([`${PYODIDE_BASE}pyodide.mjs`]);
    expect(w.posted).toHaveLength(before);
    w.send({ type: "run", id: 3, parts });
    await settle();
    expect(w.imports).not.toContain(PROBE_URL);
  });

  it("a probe sent while one runs is refused too, and a failing probe script ends as failed", async () => {
    let finish: (value: unknown) => void = () => {};
    const slow = world({ probe: () => new Promise((resolve) => (finish = resolve)) });
    slow.send({ type: "probe" });
    slow.send({ type: "probe" });
    slow.send(init);
    await settle();
    expect(slow.imports).toEqual([PROBE_URL]);
    finish(["reached"]);
    await settle();
    expect(slow.posted).toEqual([{ type: "probe", results: ["reached"] }]);

    const broken = world({ probe: () => Promise.reject(new Error("no probe script here")) });
    broken.send({ type: "probe" });
    await settle();
    expect(broken.posted).toEqual([{ type: "failed", message: "no probe script here" }]);
  });

  it("nothing is imported or posted for any other message", async () => {
    const others: unknown[] = [
      { type: "Probe" },
      { type: "probe " },
      { type: ["probe"] },
      { type: { toString: () => "probe" } },
      { kind: "probe" },
      { type: "probes" },
      { type: "step" },
      { type: "ready" },
      { type: "result", id: 1 },
      { type: "init" },
      { type: "init", harness: null },
      { type: "run", id: 1, parts },
      "probe",
      ["probe"],
      null,
    ];
    for (const message of others) {
      const w = world();
      w.send(message);
      await settle();
      expect(w.imports, JSON.stringify(message)).toEqual([]);
      expect(w.posted, JSON.stringify(message)).toEqual([]);
      expect(w.requests, JSON.stringify(message)).toEqual([]);
    }
  });
});
