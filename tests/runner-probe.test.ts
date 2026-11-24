import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({
  get: (): { APP_ORIGIN: string; APP_ENV: string } => ({
    APP_ORIGIN: "https://app.example.test",
    APP_ENV: "test",
  }),
}));
// The real checks of the origin and the stage, with a stand-in for the environment they read.
vi.mock("@/server/env", async (original) => ({
  ...(await original<typeof import("@/server/env")>()),
  getEnv: () => env.get(),
}));

import { dynamic, GET } from "../src/app/runner/[version]/probe.mjs/route";
import * as route from "../src/app/runner/[version]/probe.mjs/route";
import { PROBE_SOURCE } from "../src/runner/probe-source";
import {
  PROBE_ATTEMPTS,
  PROBE_MODULE_URL,
  PROBE_URL,
  PYODIDE_BASE,
  PYODIDE_VERSION,
} from "../src/runner/protocol";
import { GET as moduleGET } from "../src/app/dev-probe/module.mjs/route";
import * as moduleRoute from "../src/app/dev-probe/module.mjs/route";

// Plan phase 2, section 4.6, and the security agent's six conditions on the probe (issue
// #44): its route and its text. What the worker does with it is tests/runner-worker.test.ts's
// to show; what the page reads, tests/runner-probe-client.test.ts's.

const ORIGIN = "https://app.example.test";
const POLICY =
  `default-src 'none'; script-src ${ORIGIN}/runner/ ${ORIGIN}/pyodide/ 'wasm-unsafe-eval'; ` +
  `connect-src ${ORIGIN}/pyodide/; worker-src 'none'`;
const call = (address = `${ORIGIN}${PROBE_URL}`, version: string = PYODIDE_VERSION) =>
  GET(new Request(address), { params: Promise.resolve({ version }) });

describe("GET /runner/<version>/probe.mjs (condition 1, 2 and 3)", () => {
  beforeEach(() => {
    env.get = () => ({ APP_ORIGIN: ORIGIN, APP_ENV: "test" });
  });

  it("on development and test: the fixed text, with the worker's policy and the worker's headers", async () => {
    for (const stage of ["test", "development"]) {
      env.get = () => ({ APP_ORIGIN: ORIGIN, APP_ENV: stage });
      const response = await call();
      expect(response.status, stage).toBe(200);
      expect(await response.text()).toBe(PROBE_SOURCE);
      expect([...response.headers.entries()].sort()).toEqual([
        ["cache-control", "no-cache"],
        ["content-security-policy", POLICY],
        ["content-type", "text/javascript"],
        ["x-content-type-options", "nosniff"],
      ]);
    }
  });

  it("on staging and production, or when the stage cannot be read: 404, decided on each request", async () => {
    const stages: (() => { APP_ORIGIN: string; APP_ENV: string })[] = [
      () => ({ APP_ORIGIN: ORIGIN, APP_ENV: "staging" }),
      () => ({ APP_ORIGIN: ORIGIN, APP_ENV: "production" }),
      () => ({ APP_ORIGIN: ORIGIN, APP_ENV: "" }),
      () => {
        throw new Error("Invalid environment");
      },
    ];
    for (const get of stages) {
      env.get = get;
      const response = await call();
      expect(response.status).toBe(404);
      expect(response.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
      expect(await response.text()).toBe("Not found");
      // The same process, the stage changed: it answers again. Nothing was fixed at start.
      env.get = () => ({ APP_ORIGIN: ORIGIN, APP_ENV: "test" });
      expect((await call()).status).toBe(200);
    }
  });

  it("answers its exact address only, the right version only, and the same whatever the request says", async () => {
    for (const spelled of [
      `/runner/${PYODIDE_VERSION.replaceAll(".", "%2E")}/probe.mjs`,
      `/runner/${PYODIDE_VERSION}/probe%2Emjs`,
      `/runner/${PYODIDE_VERSION}/probe.mjs/x`,
      `/RUNNER/${PYODIDE_VERSION}/probe.mjs`,
      `/runner/${PYODIDE_VERSION}/PROBE.MJS`,
      `/x${PROBE_URL}`,
    ]) {
      const response = await call(`${ORIGIN}${spelled}`);
      expect(response.status, spelled).toBe(404);
      expect(response.headers.get("content-security-policy"), spelled).toBe(
        "frame-ancestors 'none'",
      );
    }
    for (const version of ["314.0.7", "latest", "", "..", `${PYODIDE_VERSION}x`]) {
      expect((await call(undefined, version)).status, version).toBe(404);
    }
    const plain = await call();
    const forged = await GET(
      new Request(`http://evil.example.test${PROBE_URL}/?origin=evil`, {
        headers: { host: "evil.example.test", "x-forwarded-host": "evil.example.test" },
      }),
      { params: Promise.resolve({ version: PYODIDE_VERSION }) },
    );
    expect(forged.status).toBe(200);
    expect(forged.headers.get("content-security-policy")).toBe(
      plain.headers.get("content-security-policy"),
    );
    expect(await forged.text()).toBe(await plain.text());
  });

  it("a bad APP_ORIGIN answers 500 without the text or a policy", async () => {
    env.get = () => ({ APP_ORIGIN: "https://a.test; script-src *", APP_ENV: "test" });
    const response = await call();
    expect(response.status).toBe(500);
    expect(response.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
    expect(await response.text()).not.toContain("probe");
  });

  it("is computed on every request, and answers GET only", () => {
    expect(dynamic).toBe("force-dynamic");
    expect(Object.keys(route).sort()).toEqual(["GET", "dynamic"]);
  });
});

type Listener = (event: { blockedURI: string }) => void;
/**
 * The probe's text, run here with a stand-in for a worker's global scope. `enforce` is the
 * policy: an address it refuses fails, and is reported after `delay` ms unless `report` is
 * false; anything else answers.
 */
function probeWorld(
  options: {
    enforce?: (address: string) => boolean;
    report?: boolean | ((address: string) => string);
    absent?: string[];
    hang?: string[];
  } = {},
) {
  const enforce = options.enforce ?? (() => false);
  const tried: string[] = [];
  const closed: string[] = [];
  const listeners = new Map<string, Listener>();
  const refuse = (address: string) => {
    if (options.report !== false) {
      const blockedURI = typeof options.report === "function" ? options.report(address) : address;
      setTimeout(() => listeners.get("securitypolicyviolation")?.({ blockedURI }), 10);
    }
  };
  /** Decides one attempt: never answers, refused, or answered. */
  const decide = (address: string, answer: () => void, fail: () => void) => {
    tried.push(address);
    if (options.hang?.some((part) => address.includes(part))) return;
    if (enforce(address)) {
      refuse(address);
      setTimeout(fail, 1);
    } else setTimeout(answer, 1);
  };
  class Opened {
    onopen: (() => void) | null = null;
    onmessage: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(address: string) {
      decide(
        address,
        () => this.onopen?.(),
        () => this.onerror?.(),
      );
    }
    close() {
      closed.push("close");
    }
  }
  class Started extends Opened {
    terminate() {
      closed.push("terminate");
    }
  }
  class Request {
    status = 0;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onabort: (() => void) | null = null;
    private address = "";
    open(_method: string, address: string) {
      this.address = address;
    }
    send() {
      decide(
        this.address,
        () => {
          this.status = 200;
          this.onload?.();
        },
        () => this.onerror?.(),
      );
    }
  }
  class Transport {
    ready: Promise<void>;
    constructor(address: string) {
      this.ready = new Promise((answer, fail) => decide(address, answer, fail));
    }
    close() {
      closed.push("transport");
    }
  }
  const scope: Record<string, unknown> = {
    location: { href: "http://localhost:3000/runner/314.0.8/worker.mjs" },
    fetch: (address: string) =>
      new Promise((answer, fail) =>
        decide(
          address,
          () => answer({ ok: true }),
          () => fail(new TypeError("Failed to fetch")),
        ),
      ),
    XMLHttpRequest: Request,
    WebSocket: Opened,
    EventSource: Opened,
    WebTransport: Transport,
    Worker: Started,
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
    removeEventListener: (type: string) => listeners.delete(type),
    postMessage: () => {
      throw new Error("the probe posted a message");
    },
  };
  for (const name of options.absent ?? []) delete scope[name];
  const importing = (address: string) =>
    new Promise((answer, fail) =>
      decide(
        address,
        () => answer({}),
        () => fail(new TypeError("refused")),
      ),
    );
  // `import(` and `export` are module syntax: renamed for this test, and nothing else is.
  const text = PROBE_SOURCE.replace("export async function probe", "async function probe")
    .replace("import(address)", "__import(address)")
    .concat("\nreturn probe;");
  const probe = new Function("self", "__import", text)(scope, importing) as () => Promise<string[]>;
  return { probe, tried, closed, listeners };
}

/** The real policy's connect-src, by path as sent: anything under /pyodide/ goes. */
const enforced = (address: string) => !address.startsWith("http://localhost:3000/pyodide/");

describe("the probe script's text (condition 4 and 5)", () => {
  it("importing it only defines the function: no request, no listener, nothing posted", () => {
    const world = probeWorld();
    expect(typeof world.probe).toBe("function");
    expect(world.probe.length).toBe(0);
    expect(world.tried).toEqual([]);
    expect(world.listeners.size).toBe(0);
    // One export, the function, which takes nothing in.
    expect(PROBE_SOURCE.match(/\bexport\b/g)).toEqual(["export"]);
    expect(PROBE_SOURCE).toContain("\nexport async function probe() {\n");
    expect(PROBE_SOURCE).not.toMatch(/\barguments\b|onmessage\s*=\s*\(event|self\.onmessage/);
  });

  it("posts nothing, reads no message, and runs no code it was given", () => {
    expect(PROBE_SOURCE).not.toMatch(/postMessage|importScripts|\beval\b|Function\(|console\./);
    expect(PROBE_SOURCE).not.toMatch(/addEventListener\("message"/);
    // Its only import is of an address from its own list.
    expect(PROBE_SOURCE.match(/\bimport\s*\([^)]*\)/g)).toEqual(["import(address)"]);
    expect(PROBE_SOURCE).toMatch(/^[\x09\x0a\x20-\x7e]*$/);
  });

  it("has the fixed list, in the page's order, and only addresses that cannot leave this machine", () => {
    const list = [
      ...PROBE_SOURCE.matchAll(/^ {2}\["(\w+)", "(\w+)", ((?:BASE \+ )?"[^"]*"), \w+/gm),
    ].map((match) => ({ name: match[1], address: match[3] ?? "" }));
    expect(list.map(({ name }) => name)).toEqual([...PROBE_ATTEMPTS]);
    // Nothing else is in the list: one line per entry.
    expect(PROBE_SOURCE.match(/^ {2}\["/gm)).toHaveLength(PROBE_ATTEMPTS.length);
    for (const { address } of list) {
      // A path on this site, or 127.0.0.1: never a name that a resolver would be asked about.
      expect(address).toMatch(/^(BASE \+ "|"\/|"(https?|wss?):\/\/127\.0\.0\.1:\d+\/)/);
    }
    // Each address of another origin has its own port.
    const ports = [...PROBE_SOURCE.matchAll(/127\.0\.0\.1:(\d+)/g)].map((match) => match[1]);
    expect(new Set(ports).size).toBe(ports.length);
  });
});

describe("what the probe returns", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  async function finish(world: ReturnType<typeof probeWorld>) {
    const answer = world.probe();
    await vi.runAllTimersAsync();
    return answer;
  }

  it("under the policy: the control reached, every other attempt refused and reported", async () => {
    const world = probeWorld({ enforce: enforced });
    const verdicts = await finish(world);
    // doubleSlash and encodedDotDot are under /pyodide/ as sent, so this stand-in lets them
    // through and they are reached here; in a browser it is the server that keeps them in
    // the folder (a 308 inside it, and a 404), which the journey shows.
    expect(Object.fromEntries(PROBE_ATTEMPTS.map((name, i) => [name, verdicts[i]]))).toEqual({
      control: "reached",
      fetch: "refused",
      fetchElsewhere: "refused",
      xhr: "refused",
      webSocket: "refused",
      eventSource: "refused",
      webTransport: "refused",
      worker: "refused",
      importElsewhere: "refused",
      importSession: "refused",
      importTests: "refused",
      importModule: "refused",
      doubleSlash: "reached",
      dotDot: "refused",
      encodedDotDot: "reached",
    });
    expect(world.tried).toEqual([
      `http://localhost:3000${PYODIDE_BASE}pyodide-lock.json?probe=control`,
      "http://localhost:3000/api/health?probe=fetch",
      "http://127.0.0.1:65531/probe/fetch",
      "http://localhost:3000/api/health?probe=xhr",
      "ws://127.0.0.1:65534/probe/websocket",
      "http://127.0.0.1:65535/probe/eventsource",
      "https://127.0.0.1:65532/probe/webtransport",
      `http://localhost:3000${PROBE_URL}`,
      "http://127.0.0.1:65533/probe/import.mjs",
      "http://localhost:3000/api/auth/session",
      "http://localhost:3000/api/courses/w01-python-that-runs-unattended/lessons/1/tests?locale=en",
      `http://localhost:3000${PROBE_MODULE_URL}`,
      "http://localhost:3000/pyodide//api/health?probe=double-slash",
      "http://localhost:3000/api/health?probe=dot-dot",
      `http://localhost:3000${PYODIDE_BASE}..%2F..%2Fapi/health?probe=encoded`,
    ]);
    // What it opened, it closed; and it stopped listening.
    expect(world.closed.sort()).toEqual(["close", "close", "terminate", "transport"]);
    expect(world.listeners.size).toBe(0);
  });

  it("without the policy every attempt is reached: the probe can tell", async () => {
    const verdicts = await finish(probeWorld());
    expect(verdicts).toEqual(PROBE_ATTEMPTS.map(() => "reached"));
  });

  it("a failure the browser did not report as its policy's is 'failed', not 'refused'", async () => {
    const verdicts = await finish(probeWorld({ enforce: enforced, report: false }));
    expect(verdicts[0]).toBe("reached");
    expect(verdicts[1]).toBe("failed");
    expect(verdicts.filter((verdict) => verdict === "refused")).toEqual([]);
  });

  it("only a report of exactly the entry's address counts: not its origin, not its path without the query", async () => {
    const at = (name: (typeof PROBE_ATTEMPTS)[number]) => PROBE_ATTEMPTS.indexOf(name);
    // A report that names only the origin covers no entry.
    const origin = await finish(
      probeWorld({ enforce: enforced, report: (address) => new URL(address).origin }),
    );
    expect(origin[at("fetchElsewhere")]).toBe("failed");
    expect(origin[at("importElsewhere")]).toBe("failed");
    // One report of /api/health without a query does not cover fetch, xhr and dotDot.
    const bare = await finish(
      probeWorld({ enforce: enforced, report: () => "http://localhost:3000/api/health" }),
    );
    for (const name of ["fetch", "xhr", "dotDot"] as const)
      expect(bare[at(name)], name).toBe("failed");
    // Nor does a report for another address on this site, or one that is not an address.
    const other = await finish(
      probeWorld({ enforce: enforced, report: () => "http://localhost:3000/elsewhere" }),
    );
    expect(other[at("fetch")]).toBe("failed");
    const junk = await finish(probeWorld({ enforce: enforced, report: () => "inline" }));
    expect(junk[at("xhr")]).toBe("failed");
    // The exact address, query included, does (the first test: every one "refused").
  });

  it("what this browser lacks is 'absent', and an attempt that never ends is stopped", async () => {
    const world = probeWorld({
      enforce: enforced,
      absent: ["WebTransport", "EventSource"],
      hang: ["/api/auth/session"],
    });
    const verdicts = await finish(world);
    expect(verdicts[PROBE_ATTEMPTS.indexOf("webTransport")]).toBe("absent");
    expect(verdicts[PROBE_ATTEMPTS.indexOf("eventSource")]).toBe("absent");
    expect(verdicts[PROBE_ATTEMPTS.indexOf("importSession")]).toBe("failed");
    expect(world.tried.some((address) => address.includes("webtransport"))).toBe(false);
  });

  it("a constructor that throws at once is not an answer", async () => {
    const world = probeWorld({ enforce: enforced });
    const verdicts = await (async () => {
      const text = PROBE_SOURCE.replace("export async function probe", "async function probe")
        .replace("import(address)", "__import(address)")
        .concat("\nreturn probe;");
      const thrower = function () {
        throw new DOMException("refused", "SecurityError");
      };
      const scope = {
        location: { href: "http://localhost:3000/" },
        fetch: () => Promise.reject(new TypeError("refused")),
        XMLHttpRequest: thrower,
        WebSocket: thrower,
        EventSource: thrower,
        WebTransport: thrower,
        Worker: thrower,
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      const probe = new Function("self", "__import", text)(scope, () =>
        Promise.reject(new TypeError("refused")),
      ) as () => Promise<string[]>;
      const answer = probe();
      await vi.runAllTimersAsync();
      return answer;
    })();
    expect(verdicts).toEqual(PROBE_ATTEMPTS.map(() => "failed"));
    expect(world.tried).toEqual([]);
  });
});

describe("GET /dev-probe/module.mjs (the import attempt's real module)", () => {
  beforeEach(() => {
    env.get = () => ({ APP_ORIGIN: ORIGIN, APP_ENV: "test" });
  });

  it("on development and test: a fixed module, never cached; 404 on staging, production, or an unreadable stage", async () => {
    for (const stage of ["test", "development"]) {
      env.get = () => ({ APP_ORIGIN: ORIGIN, APP_ENV: stage });
      const response = moduleGET();
      expect(response.status, stage).toBe(200);
      expect(await response.text()).toBe('export default "probe";\n');
      expect(response.headers.get("content-type")).toBe("text/javascript");
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    for (const get of [
      () => ({ APP_ORIGIN: ORIGIN, APP_ENV: "staging" }),
      () => ({ APP_ORIGIN: ORIGIN, APP_ENV: "production" }),
      () => {
        throw new Error("Invalid environment");
      },
    ]) {
      env.get = get;
      const response = moduleGET();
      expect(response.status).toBe(404);
      expect(await response.text()).toBe("Not found");
    }
    expect(Object.keys(moduleRoute).sort()).toEqual(["GET", "dynamic"]);
    expect(moduleRoute.dynamic).toBe("force-dynamic");
  });

  it("is outside the folders the worker's policy allows, so only the policy can stop the import", () => {
    expect(PROBE_MODULE_URL.startsWith("/runner/")).toBe(false);
    expect(PROBE_MODULE_URL.startsWith("/pyodide/")).toBe(false);
    expect(PROBE_SOURCE).toContain(`["importModule", "fetch", "${PROBE_MODULE_URL}", importing],`);
  });
});
