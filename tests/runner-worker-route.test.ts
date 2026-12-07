import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({
  get: (): { APP_ORIGIN: string } => ({ APP_ORIGIN: "https://app.example.test" }),
}));
// The real check of the origin, with a stand-in for the environment it reads.
vi.mock("@/server/env", async (original) => ({
  ...(await original<typeof import("@/server/env")>()),
  getEnv: () => env.get(),
}));

import { dynamic, GET } from "../src/app/runner/[version]/worker.mjs/route";
import * as route from "../src/app/runner/[version]/worker.mjs/route";
import {
  PROBE_URL,
  PYODIDE_PACKAGES_BASE,
  PYODIDE_VERSION,
  WORKER_URL,
} from "../src/runner/protocol";
import { WORKER_SOURCE } from "../src/runner/worker-source";

const ORIGIN = "https://app.example.test";
const url = `${ORIGIN}${WORKER_URL}`;
const call = (request: Request, version: string = PYODIDE_VERSION) =>
  GET(request, { params: Promise.resolve({ version }) });
const snapshot = async (response: Response) => ({
  status: response.status,
  headers: [...response.headers.entries()].sort(),
  body: await response.text(),
});

beforeEach(() => {
  env.get = () => ({ APP_ORIGIN: ORIGIN });
});

describe("GET /runner/<version>/worker.mjs", () => {
  it("answers the fixed worker text with the policy built from APP_ORIGIN, and nothing else", async () => {
    const response = await call(new Request(url));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(WORKER_SOURCE);
    expect([...response.headers.entries()].sort()).toEqual([
      ["cache-control", "no-cache"],
      [
        "content-security-policy",
        `default-src 'none'; script-src ${ORIGIN}/runner/ ${ORIGIN}/pyodide/ 'wasm-unsafe-eval'; ` +
          `connect-src ${ORIGIN}/pyodide/; worker-src 'none'`,
      ],
      ["content-type", "text/javascript"],
      ["x-content-type-options", "nosniff"],
    ]);
  });

  it("a forged Host, X-Forwarded-Host, Origin, cookie or query changes nothing", async () => {
    const plain = await snapshot(await call(new Request(url)));
    const forged = new Request(`http://evil.example.test${WORKER_URL}?origin=http://evil.example`, {
      headers: {
        host: "evil.example.test",
        "x-forwarded-host": "evil.example.test",
        "x-forwarded-proto": "http",
        forwarded: "host=evil.example.test",
        origin: "http://evil.example.test",
        referer: "http://evil.example.test/",
        cookie: "theme=dark",
      },
    });
    const answer = await snapshot(await call(forged));
    expect(answer).toEqual(plain);
    expect(JSON.stringify(answer)).not.toContain("evil");
  });

  it("an unset APP_ORIGIN answers 500 without the worker text or a policy", async () => {
    const broken = [
      () => ({ APP_ORIGIN: "" }),
      () => {
        throw new Error("Invalid environment: APP_ORIGIN: is required on staging and production");
      },
    ];
    for (const get of broken) {
      env.get = get;
      const response = await call(new Request(url));
      expect(response.status).toBe(500);
      expect(response.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      const body = await response.text();
      expect(body).not.toContain("loadPyodide");
      expect(body).not.toContain("APP_ORIGIN: is required");
    }
  });

  it("never falls back to 'self' or to a value that is not a bare origin", async () => {
    for (const bad of [
      "'self'",
      "*",
      "https://a.test/",
      "https://a.test; script-src *",
      "a.test",
      // Each of these is a host to a URL parser, and would split or widen the policy.
      "https://a.test;script-src",
      "https://a.test,b.test",
      "https://a.test'unsafe-inline'",
      "https://*.a.test",
      "https://*",
      "https://A.test",
    ]) {
      env.get = () => ({ APP_ORIGIN: bad });
      const response = await call(new Request(url));
      expect(response.status, bad).toBe(500);
      expect(response.headers.get("content-security-policy"), bad).toBe("frame-ancestors 'none'");
    }
    for (const file of [
      "../src/app/runner/[version]/worker.mjs/route.ts",
      "../src/app/runner/[version]/probe.mjs/route.ts",
      "../src/server/runner-script.ts",
    ]) {
      expect(readFileSync(path.resolve(import.meta.dirname, file), "utf8"), file).not.toContain(
        "'self'",
      );
    }
  });

  it("a wrong version is 404, whatever it looks like, and is the same for all of them", async () => {
    const wrong = [
      "314.0.7",
      "latest",
      "",
      `${PYODIDE_VERSION}x`,
      ` ${PYODIDE_VERSION}`,
      "..",
      "%2e%2e",
    ];
    for (const version of wrong) {
      const response = await call(new Request(url), version);
      expect(response.status, version).toBe(404);
      expect(response.headers.get("content-security-policy"), version).toBe(
        "frame-ancestors 'none'",
      );
      expect(await response.text(), version).toBe("Not found");
    }
  });

  it("answers its exact address only: another spelling of it would not carry the worker's policy", async () => {
    // Next hands the handler a decoded segment; the page policy's rule sees the address as sent.
    for (const spelled of [
      `/runner/${PYODIDE_VERSION.replaceAll(".", "%2E")}/worker.mjs`,
      `/runner/${PYODIDE_VERSION}/worker%2Emjs`,
      `/runner/${PYODIDE_VERSION}/worker.mjs/x`,
      `/RUNNER/${PYODIDE_VERSION}/worker.mjs`,
      `/runner/${PYODIDE_VERSION}/WORKER.MJS`,
      `/x${WORKER_URL}`,
    ]) {
      const response = await call(new Request(`${ORIGIN}${spelled}`));
      expect(response.status, spelled).toBe(404);
      expect(response.headers.get("content-security-policy"), spelled).toBe(
        "frame-ancestors 'none'",
      );
      expect(await response.text(), spelled).toBe("Not found");
    }
    for (const same of [`${WORKER_URL}/`, `${WORKER_URL}?x=1`, `${WORKER_URL}#x`]) {
      const response = await call(new Request(`${ORIGIN}${same}`));
      expect(response.status, same).toBe(200);
      expect(response.headers.get("content-security-policy"), same).toContain("default-src 'none'");
    }
  });

  it("is computed on every request, and answers GET only", () => {
    expect(dynamic).toBe("force-dynamic");
    expect(Object.keys(route).sort()).toEqual(["GET", "dynamic"]);
  });
});

describe("the worker's text", () => {
  it("is short, plain JavaScript that imports nothing from the application", () => {
    // Under 104 lines: 100 before the probe branch, which the security agent allowed four
    // lines and no more (ruling of 2026-11-23; plan 4.2). The three pins below go with it.
    expect(WORKER_SOURCE.split("\n").length).toBeLessThan(104);
    // What it reads of a message: the harness, and a run's id and parts. Nothing else.
    const read = [...WORKER_SOURCE.matchAll(/\bmessage\.(\w+)/g)].map((match) => match[1]);
    expect([...new Set(read)].sort()).toEqual(["harness", "id", "parts", "type"]);
    expect(WORKER_SOURCE).not.toContain("allowHostImports");
    // It never writes to the console: a browser's console travels with error reports.
    expect(WORKER_SOURCE).not.toMatch(/console\s*\./);
    expect(WORKER_SOURCE).toContain(`const BASE = "/pyodide/${PYODIDE_VERSION}/";`);
    expect(WORKER_SOURCE).not.toMatch(/importScripts|\beval\b|Function\(|https?:\/\//);
    // ASCII only: the response names no charset.
    expect(WORKER_SOURCE).toMatch(/^[\x09\x0a\x20-\x7e]*$/);
  });

  // W1 (issue #140, 3.3): the wheels' folder and the integrity check, in two edited lines.
  it("loads packages from their own folder and checks them against the lock file, in its two lines", () => {
    expect(WORKER_SOURCE).toContain(
      `    pyodide = await loadPyodide({ indexURL: BASE, packageBaseUrl: new URL("${PYODIDE_PACKAGES_BASE}", self.location).href, stdout: quiet, stderr: quiet });\n`,
    );
    expect(WORKER_SOURCE).toContain(
      "    await pyodide.loadPackagesFromImports(code, { messageCallback: quiet, errorCallback: quiet, checkIntegrity: true }).catch(quiet);\n",
    );
    expect(WORKER_SOURCE.match(/packageBaseUrl/g)).toHaveLength(1);
    expect(WORKER_SOURCE.match(/checkIntegrity/g)).toHaveLength(1);
    expect(WORKER_SOURCE.match(/loadPackagesFromImports|loadPackage\b/g)).toHaveLength(1);
    expect(WORKER_SOURCE).not.toMatch(/checkIntegrity: false|lockFileURL|lockFileContents|https:/);
  });

  // R3 (plan 4.2 "Output"): streaming took no new line. The job asks the harness to stream,
  // and the harness's one way out is the function handed to it, which posts output under
  // the job's id with exactly three of its arguments. Nothing else posts output.
  it("streams output through one function handed to the harness, and posts it nowhere else", () => {
    expect(WORKER_SOURCE).toContain("  const job = { parts: parts.map(part), stream: true };\n");
    expect(WORKER_SOURCE).toContain(
      '  const result = JSON.parse(run(JSON.stringify(job), (stream, text, cut) => post({ type: "output", id, stream: String(stream), text: String(text), cut: cut === true })));\n',
    );
    expect(WORKER_SOURCE.match(/"output"/g)).toHaveLength(1);
    expect(WORKER_SOURCE.match(/\brun\(/g)).toHaveLength(1);
  });

  // The security agent's three pins on the probe branch (plan 4.6). A change to any of
  // them goes back to the security agent.
  it("holds exactly two imports: Pyodide's loader, and the probe script from its fixed address", () => {
    const imports = WORKER_SOURCE.match(/\bimport\b[^\n]*/g) ?? [];
    expect(imports.map((line) => /\bimport\s*\([^)]*\)/.exec(line)?.[0])).toEqual([
      'import(BASE + "pyodide.mjs")',
      "import(PROBE)",
    ]);
    expect(WORKER_SOURCE).toContain(`const PROBE = "${PROBE_URL}";\n`);
    expect(PROBE_URL).toBe(`/runner/${PYODIDE_VERSION}/probe.mjs`);
    // PROBE is named once more, in the branch, and nowhere else.
    expect(WORKER_SOURCE.match(/\bPROBE\b/g)).toHaveLength(2);
  });

  it("has the probe branch exactly as ruled, and nowhere else posts a probe result", () => {
    const branch = [
      '  } else if (message.type === "probe" && !started) {',
      "    started = true; // No init after a probe, so no run: a probe never shares a worker with a program.",
      '    post({ type: "probe", results: await (await import(PROBE)).probe() });',
      '  } else if (message.type === "run" && run && ',
    ].join("\n");
    expect(WORKER_SOURCE).toContain(branch);
    expect(WORKER_SOURCE.match(/"probe"/g)).toHaveLength(2);
    // The branch follows init's, so init is accepted only while nothing has started either.
    expect(WORKER_SOURCE).toContain(
      'if (message.type === "init" && !started && typeof message.harness === "string") {',
    );
  });
});
