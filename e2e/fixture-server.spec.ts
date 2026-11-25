import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { FIXTURE_NOW } from "../playwright.config";

// Plan item FX1, what keeps the fixture server's switches and content out of staging and
// production. Both checks read or start the production build the Playwright web server
// made (playwright.config.ts builds it before either server starts, after compiling the
// fixture content, so the fixture folder exists while the build traces its files).
const root = path.resolve(__dirname, "..");
const next = path.join(root, ".next");
const FIXTURE_DIR = ".content-fixture";

/** Every file a build's trace lists, as a path relative to the project, per trace file. */
function traces(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && entry.name !== "cache") walk(full);
      else if (entry.name.endsWith(".nft.json")) {
        const { files } = JSON.parse(readFileSync(full, "utf8")) as { files: string[] };
        found.set(
          path.relative(next, full),
          files.map((file) => path.relative(root, path.resolve(path.dirname(full), file))),
        );
      }
    }
  };
  walk(next);
  return found;
}

test.describe("the build", () => {
  test("its file trace lists no file of the fixture content (or any other CONTENT_DIR folder), and does list the real content", () => {
    // The fixture folder was there when the build ran, so its absence below means something.
    const manifest = path.join(root, FIXTURE_DIR, "manifest.json");
    expect(existsSync(manifest), "pnpm content:build-fixture ran before the build").toBe(true);
    expect(statSync(manifest).mtimeMs).toBeLessThan(statSync(path.join(next, "BUILD_ID")).mtimeMs);

    const all = traces();
    expect(all.size).toBeGreaterThan(10);
    expect(all.has("next-server.js.nft.json")).toBe(true);
    const fixture = [...all].flatMap(([trace, files]) =>
      files
        .filter((file) => file.startsWith(".content-") || file.startsWith("tests/fixtures/"))
        .map((file) => `${trace}: ${file}`),
    );
    expect(fixture).toEqual([]);
    // The reader sees what a trace holds: the real content is there, for the tests route.
    const route = all.get("server/app/api/courses/[courseId]/lessons/[n]/tests/route.js.nft.json");
    expect(route).toContain(".content/manifest.json");
    // No standalone output is configured; if one appears, it must not carry the folder.
    expect(existsSync(path.join(next, "standalone", FIXTURE_DIR))).toBe(false);
  });
});

/** Starts the build as `next start` with exactly this environment; resolves with how it ended. */
function start(port: number, env: Record<string, string>) {
  const server = spawn(
    process.execPath,
    [path.join(root, "node_modules/next/dist/bin/next"), "start", "-p", String(port)],
    {
      cwd: root,
      // Exactly what is given, as on a host: Next's own reading of .env files is switched
      // off (it skips them once it has processed the environment), so that a developer's
      // .env cannot set APP_ENV for the "unset" case.
      env: {
        NODE_ENV: "production",
        NEXT_TELEMETRY_DISABLED: "1",
        PATH: process.env.PATH ?? "",
        DATABASE_URL: process.env.DATABASE_URL ?? "",
        AUTH_SECRET: process.env.AUTH_SECRET ?? "",
        __NEXT_PROCESSED_ENV: "true",
        PORT: String(port),
        ...env,
      },
    },
  );
  let output = "";
  server.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
  server.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
  const ended = new Promise<number | null>((resolve) => server.once("exit", resolve));
  return { server, ended, output: () => output };
}

test.describe("start-up off the test stage", () => {
  const production = {
    APP_ORIGIN: "https://promoted.example.test",
    AUTH_URL: "https://promoted.example.test",
    SIGN_IN_LIMIT_KEY: randomBytes(32).toString("hex"), // made per run, never committed
    CLIENT_IP_HEADER: "x-test-only-client-ip",
  };
  const values = { CONTENT_DIR: FIXTURE_DIR, TEST_NOW: FIXTURE_NOW };

  test("with CONTENT_DIR or TEST_NOW set, a staging, production or stage-less start exits with code 1, naming the variable and never its value", async ({
    baseURL,
  }, testInfo) => {
    test.setTimeout(180_000);
    const port = Number(new URL(baseURL ?? "").port) + 60 + testInfo.parallelIndex;
    for (const stage of ["staging", "production", undefined]) {
      for (const [name, value] of Object.entries(values)) {
        const where = `${name} on ${stage ?? "no stage"}`;
        const run = start(port, {
          ...production,
          ...(stage ? { APP_ENV: stage } : {}),
          [name]: value,
        });
        const code = await Promise.race([
          run.ended,
          new Promise<"running">((resolve) => setTimeout(() => resolve("running"), 30_000)),
        ]);
        if (code === "running") run.server.kill("SIGKILL");
        expect(code, `${where}: the process exits`).toBe(1);
        const lines = run.output().split("\n");
        expect(lines, where).toContain(
          `Invalid environment: ${name}: is allowed only when APP_ENV is development or test`,
        );
        expect(run.output(), where).not.toContain(value);
      }
    }

    // The control: the same start without them serves (so the exits above are theirs).
    const control = start(port, { ...production, APP_ENV: "production" });
    try {
      await expect
        .poll(
          () =>
            fetch(`http://localhost:${port}/api/health`).then(
              (r) => r.status,
              () => 0,
            ),
          { timeout: 60_000 },
        )
        .toBe(200);
    } finally {
      control.server.kill("SIGTERM");
      await control.ended;
    }
  });
});

// Follow-up 7 of #104: a CONTENT_DIR folder that was never compiled stops a test start,
// with the variable and the folder named, instead of a server that answers "not found".
test.describe("start-up on the test stage", () => {
  test("with CONTENT_DIR naming a folder that has no manifest, the start exits with code 1 naming the variable and the folder; with the fixture's folder it serves", async ({
    baseURL,
  }, testInfo) => {
    test.setTimeout(120_000);
    const port = Number(new URL(baseURL ?? "").port) + 70 + testInfo.parallelIndex;
    const folder = ".content-never-built";
    expect(existsSync(path.join(root, folder))).toBe(false);
    const run = start(port, { APP_ENV: "test", CONTENT_DIR: folder });
    const code = await Promise.race([
      run.ended,
      new Promise<"running">((resolve) => setTimeout(() => resolve("running"), 30_000)),
    ]);
    if (code === "running") run.server.kill("SIGKILL");
    expect(code).toBe(1);
    expect(run.output().split("\n")).toContain(
      `Invalid environment: CONTENT_DIR: the folder ${folder} has no manifest.json; compile it first (pnpm content:build-fixture compiles .content-fixture)`,
    );

    // The control: the same start with the compiled fixture folder serves.
    const control = start(port, { APP_ENV: "test", CONTENT_DIR: FIXTURE_DIR });
    try {
      await expect
        .poll(
          () =>
            fetch(`http://localhost:${port}/api/health`).then(
              (r) => r.status,
              () => 0,
            ),
          { timeout: 60_000 },
        )
        .toBe(200);
    } finally {
      control.server.kill("SIGTERM");
      await control.ended;
    }
  });
});
