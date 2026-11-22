import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { PYODIDE_BASE, PYODIDE_VERSION, WORKER_URL } from "../src/runner/protocol";

// Plan phase 2, items R1a and R1b (sections 4.2, 4.6 and 11.4): the worker and Pyodide's
// files as a browser gets them, and the page's client in front of the worker (parts 1 and
// 2 of R1b). The full check page with its runs, limits, progress line, retry and probes,
// and the Firefox and WebKit projects, arrive with part 3.
const root = path.resolve(__dirname, "..");
const manifest = JSON.parse(
  readFileSync(path.join(root, "scripts/pyodide/core-files.json"), "utf8"),
) as { version: string; files: Record<string, string> };

const policy = (origin: string) =>
  `default-src 'none'; script-src ${origin}/runner/ ${origin}/pyodide/ 'wasm-unsafe-eval'; ` +
  `connect-src ${origin}/pyodide/; worker-src 'none'`;
const originOf = (baseURL: string | undefined) => new URL(baseURL ?? "").origin;

test.describe("/dev/runner", () => {
  test("the worker starts under its policy, passes its self-test, imports Pyodide and runs Python", async ({
    page,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const consoleLines: string[] = [];
    page.on("console", (line) => {
      if (/says|Traceback/.test(line.text())) consoleLines.push(line.text());
    });
    const worker = page.waitForResponse((response) => response.url().endsWith(WORKER_URL));
    const loaded: string[] = [];
    page.on("response", (response) => {
      const { pathname } = new URL(response.url());
      if (pathname.startsWith("/pyodide/")) loaded.push(`${response.status()} ${pathname}`);
    });

    await page.goto("/en/dev/runner");
    expect((await worker).headers()["content-security-policy"]).toBe(policy(originOf(baseURL)));

    const status = page.getByRole("status");
    await expect(status).toHaveAttribute("data-state", "ready", { timeout: 90_000 });
    await expect(status).toHaveText(`Python is ready (Pyodide ${PYODIDE_VERSION}).`);
    // The fixed program ran in the interpreter, through the harness the validator uses.
    await expect(page.locator("pre")).toHaveText("Python 3 says 45");

    // Everything it loaded came from the versioned folder and was found there.
    expect(loaded.length).toBeGreaterThanOrEqual(5);
    for (const line of loaded) {
      expect(line.startsWith(`200 ${PYODIDE_BASE}`) || line.startsWith(`304 ${PYODIDE_BASE}`)).toBe(
        true,
      );
      expect(line.slice(4 + PYODIDE_BASE.length)).toMatch(/^[\w.-]+$/);
    }
    for (const name of Object.keys(manifest.files)) {
      expect(
        loaded.some((line) => line.endsWith(`/${name}`)),
        name,
      ).toBe(true);
    }
    expect(errors).toEqual([]);
    // Nothing the worker or the program said went to the browser's console, which would
    // travel with an error report.
    expect(consoleLines).toEqual([]);

    // A phone in portrait: nothing scrolls sideways.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("a worker served without its policy reports unsafe, loads no Pyodide and runs nothing", async ({
    page,
  }) => {
    // The same script with the policy header taken off: what a wrong deployment would send.
    await page.route(`**${WORKER_URL}`, async (route) => {
      const response = await route.fetch();
      const headers = { ...response.headers() };
      delete headers["content-security-policy"];
      await route.fulfill({ response, headers });
    });
    const core: string[] = [];
    page.on("request", (request) => {
      if (/pyodide\.(asm\.)?(mjs|wasm)$/.test(request.url())) core.push(request.url());
    });

    await page.goto("/en/dev/runner");
    const status = page.getByRole("status");
    await expect(status).toHaveAttribute("data-state", "unsafe", { timeout: 30_000 });
    await expect(status).toContainText("will not run any code");
    await expect(page.locator("pre")).toHaveCount(0);
    expect(core).toEqual([]);
  });

  test("when no Pyodide file answers, a refused request proves nothing: not ready, not 'unsafe', and nothing runs", async ({
    page,
  }) => {
    // The positive control fails: this is a connection that does not work, which is not
    // evidence about the policy either way. The page says Python could not be loaded.
    await page.route(`**${PYODIDE_BASE}**`, (route) => route.abort());
    const core: string[] = [];
    page.on("request", (request) => {
      if (/pyodide\.(asm\.)?(mjs|wasm)$/.test(request.url())) core.push(request.url());
    });
    await page.goto("/en/dev/runner");
    const status = page.getByRole("status");
    await expect(status).toHaveAttribute("data-state", "failed", { timeout: 30_000 });
    await expect(status).toContainText("Python could not be loaded");
    await expect(page.locator("pre")).toHaveCount(0);
    expect(core).toEqual([]);
  });

  test("a browser without WebAssembly is told it is unsupported; no worker starts and nothing runs", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      // @ts-expect-error -- removed on purpose: a browser that cannot start the runner
      delete globalThis.WebAssembly;
    });
    const asked: string[] = [];
    page.on("request", (request) => {
      const { pathname } = new URL(request.url());
      if (pathname.startsWith("/runner/") || pathname.startsWith("/pyodide/")) asked.push(pathname);
    });
    await page.goto("/en/dev/runner");
    const status = page.getByRole("status");
    await expect(status).toHaveAttribute("data-state", "unsupported");
    await expect(status).toContainText("This browser cannot run Python here");
    // Final: it is still so after a while, with no worker and no output.
    await page.waitForTimeout(2_000);
    await expect(status).toHaveAttribute("data-state", "unsupported");
    await expect(page.locator("pre")).toHaveCount(0);
    expect(asked).toEqual([]);
  });

  // With the first worker ready and the network gone, a spare that could not load used to
  // be started again at once: thousands of workers and requests in seconds. A spare that
  // fails is now left alone until a Run needs a worker.
  for (const cause of ["unreachable", "500", "control"] as const) {
    test(`when later workers cannot load (${cause}), the page does not keep starting them`, async ({
      page,
    }) => {
      test.setTimeout(120_000);
      let scripts = 0;
      let controls = 0;
      await page.route(`**${WORKER_URL}`, async (route) => {
        scripts += 1;
        // The first worker starts as usual; every later one meets the failure.
        if (scripts === 1 || cause === "control") await route.continue();
        else if (cause === "unreachable") await route.abort();
        else await route.fulfill({ status: 500, contentType: "text/plain", body: "no" });
      });
      if (cause === "control") {
        await page.route(`**${PYODIDE_BASE}pyodide-lock.json`, async (route) => {
          if (route.request().method() !== "HEAD") return route.continue();
          controls += 1;
          // The first worker's two controls answer; no later one does.
          if (controls <= 2) await route.continue();
          else await route.abort();
        });
      }
      await page.goto("/en/dev/runner");
      await expect(page.locator("pre")).toHaveText("Python 3 says 45", { timeout: 90_000 });
      // The Run used the first worker up, so one more is started for the next Run; it
      // fails too, and the page says so and waits.
      const status = page.getByRole("status");
      await expect(status).toHaveAttribute("data-state", "failed", { timeout: 30_000 });
      await page.waitForTimeout(3_000);
      const after = scripts;
      // One that worked, the spare, and the one after the Run: no more, however long.
      expect(after).toBeLessThanOrEqual(3);
      await page.waitForTimeout(3_000);
      expect(scripts).toBe(after);
      if (cause === "control") expect(controls).toBeLessThanOrEqual(4);
    });
  }

  for (const [locale, title] of [
    ["ru", "Проверка запуска кода"],
    ["uz", "Kod ishga tushirishni tekshirish"],
  ] as const) {
    test(`its strings are translated (${locale})`, async ({ page }) => {
      await page.goto(`/${locale}/dev/runner`);
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
      await expect(page.getByRole("status")).not.toHaveText(/Python is ready|Starting Python/);
    });
  }
});

test.describe("what the server sends", () => {
  const types: Record<string, string> = {
    // Set in next.config.ts: Next's own answer for .mjs is the obsolete application/javascript.
    "pyodide.mjs": "text/javascript",
    "pyodide.asm.mjs": "text/javascript",
    "pyodide.asm.wasm": "application/wasm",
    "pyodide-lock.json": "application/json",
    "python_stdlib.zip": "application/zip",
  };

  test("every Pyodide file: 200 without a redirect, the listed bytes, its type, compressed, kept for good", async ({
    request,
  }) => {
    expect(Object.keys(manifest.files).sort()).toEqual(Object.keys(types).sort());
    for (const [name, sha256] of Object.entries(manifest.files)) {
      const response = await request.get(`${PYODIDE_BASE}${name}`, {
        maxRedirects: 0,
        headers: { "Accept-Encoding": "gzip, br" },
      });
      expect(response.status(), name).toBe(200);
      const headers = response.headers();
      expect((headers["content-type"] ?? "").split(";")[0], name).toBe(types[name]);
      expect(headers["cache-control"], name).toBe("public, max-age=31536000, immutable");
      expect(headers["x-content-type-options"], name).toBe("nosniff");
      // The standard library is a zip archive, compressed in itself: sending it through
      // gzip again saves under 2%, and the server does not. Everything else is compressed
      // on the way.
      if (name !== "python_stdlib.zip") {
        expect(headers["content-encoding"], name).toMatch(/^(gzip|br)$/);
      }
      const body = await response.body();
      expect(createHash("sha256").update(body).digest("hex"), name).toBe(sha256);
      if (name === "python_stdlib.zip") {
        // A zip whose first entry is deflated (method 8), not stored.
        expect(body.subarray(0, 4).toString("latin1")).toBe("PK\u0003\u0004");
        expect(body.readUInt16LE(8)).toBe(8);
      }
    }
  });

  test("nothing under /pyodide/ or /runner/ redirects, and what is not there is not cached", async ({
    request,
    baseURL,
  }) => {
    const absent = [
      "/pyodide",
      "/pyodide/",
      "/pyodide/latest",
      "/pyodide/en",
      "/pyodide/en/sign-in/",
      `/pyodide/${PYODIDE_VERSION}`,
      `/pyodide/${PYODIDE_VERSION}/`,
      `/pyodide/${PYODIDE_VERSION}/numpy.whl`,
      `/pyodide/${PYODIDE_VERSION}/pyodide.js`,
      `/pyodide/${PYODIDE_VERSION}/pyodide.mjs.map`,
      `/pyodide/${PYODIDE_VERSION}/package.json`,
      "/runner",
      "/runner/",
      `/runner/${PYODIDE_VERSION}`,
      `/runner/${PYODIDE_VERSION}/`,
      "/runner/latest/worker.mjs",
      "/runner/en/sign-in",
      "/runner/en/sign-in/",
    ];
    for (const address of absent) {
      const response = await request.get(address, { maxRedirects: 0 });
      expect(response.status(), address).toBe(404);
      expect(response.headers()["location"], address).toBeUndefined();
      expect(response.headers()["cache-control"] ?? "", address).not.toContain("immutable");
    }
    // A final slash after a real file is answered, not redirected.
    for (const address of [`${PYODIDE_BASE}pyodide.mjs/`, `${WORKER_URL}/`]) {
      const response = await request.get(address, { maxRedirects: 0 });
      expect(response.status(), address).toBe(200);
    }
    expect((await request.get(`${WORKER_URL}/`)).headers()["content-security-policy"]).toBe(
      policy(originOf(baseURL)),
    );

    // The worker's text is answered at its exact address only. Any other spelling would
    // get the page's policy from next.config.ts in place of the worker's own, so it is
    // not found: nowhere is the script served without the policy that confines it.
    const version = PYODIDE_VERSION.replaceAll(".", "%2E");
    for (const spelled of [
      `/runner/${version}/worker.mjs`,
      `/runner/${PYODIDE_VERSION}/worker%2Emjs`,
      `/runner/${PYODIDE_VERSION}/worker%2emjs`,
      `/runner/${PYODIDE_VERSION}/worker.mjs%2F`,
      `/runner/${PYODIDE_VERSION}%2Fworker.mjs`,
      `/RUNNER/${PYODIDE_VERSION}/worker.mjs`,
      `/runner/${PYODIDE_VERSION}/WORKER.MJS`,
      `/runner/${PYODIDE_VERSION}/worker.mjs/x`,
    ]) {
      const response = await request.get(spelled, { maxRedirects: 0 });
      expect(response.status(), spelled).toBe(404);
      expect(await response.text(), spelled).not.toContain("loadPyodide");
    }
    for (const same of [WORKER_URL, `${WORKER_URL}/`, `${WORKER_URL}?x=1`]) {
      const response = await request.get(same, { maxRedirects: 0 });
      expect(response.status(), same).toBe(200);
      expect(response.headers()["content-security-policy"], same).toBe(policy(originOf(baseURL)));
    }

    // The one redirect that is left: Next's server answers 308 to any address with a
    // doubled slash before anything of ours runs, and has no setting for it. It only
    // removes slashes, so it cannot lead out of the folder; that is pinned here.
    for (const [address, target] of [
      [`/pyodide/${PYODIDE_VERSION}//pyodide.mjs`, `${PYODIDE_BASE}pyodide.mjs`],
      ["/pyodide//example.test/x", "/pyodide/example.test/x"],
      ["/pyodide//api/health", "/pyodide/api/health"],
      [`/runner//${PYODIDE_VERSION}/worker.mjs`, WORKER_URL],
    ] as const) {
      const response = await request.get(address, { maxRedirects: 0 });
      expect(response.status(), address).toBe(308);
      expect(response.headers()["location"], address).toBe(target);
    }

    // Everywhere else a final slash is dropped by a redirect, as before this item.
    for (const [address, target] of [
      ["/en/sign-in/", "/en/sign-in"],
      ["/en/sign-in/?error=x", "/en/sign-in?error=x"],
      ["/api/health/", "/api/health"],
    ] as const) {
      const response = await request.get(address, { maxRedirects: 0 });
      expect(response.status(), address).toBe(308);
      expect(response.headers()["location"], address).toBe(target);
    }
  });

  test("the worker script: its policy with this site's origin, never cached, GET only, no cookie, no CORS", async ({
    request,
    baseURL,
  }) => {
    const response = await request.get(WORKER_URL, {
      maxRedirects: 0,
      headers: { Origin: "http://other.example.test", "X-Forwarded-Host": "other.example.test" },
    });
    expect(response.status()).toBe(200);
    const headers = response.headers();
    // One policy, exactly: the page policy from next.config.ts is replaced, not added.
    expect(headers["content-security-policy"]).toBe(policy(originOf(baseURL)));
    expect(headers["content-type"]).toBe("text/javascript");
    expect(headers["cache-control"]).toBe("no-cache");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["set-cookie"]).toBeUndefined();
    expect(Object.keys(headers).filter((name) => name.startsWith("access-control"))).toEqual([]);
    expect(JSON.stringify(headers)).not.toContain("other.example.test");
    expect(await response.text()).toContain(`const BASE = "${PYODIDE_BASE}";`);

    for (const method of ["post", "put", "delete", "patch"] as const) {
      const refused = await request[method](WORKER_URL, { maxRedirects: 0 });
      expect(refused.status(), method).toBe(405);
    }
  });

  test("every page: nosniff, a referrer policy, and no framing", async ({ request }) => {
    for (const address of [
      "/en/sign-in",
      "/ru/dev/runner",
      "/en/no-such-page",
      "/api/health",
      // Under /runner/, everything but the worker's script itself is a page like any other.
      "/runner/nothing-here",
      `/runner/${PYODIDE_VERSION}/other.mjs`,
    ]) {
      const headers = (await request.get(address)).headers();
      expect(headers["x-content-type-options"], address).toBe("nosniff");
      expect(headers["referrer-policy"], address).toBe("strict-origin-when-cross-origin");
      expect(headers["content-security-policy"], address).toBe("frame-ancestors 'none'");
      expect(headers["x-frame-options"], address).toBe("DENY");
    }

    // Next matches a header rule without regard to case, so these two spellings are left
    // out of the frame-ancestors rule with the worker's script. They are "not found" pages
    // all the same, and must not be framed: the older header covers them.
    for (const address of [
      `/RUNNER/${PYODIDE_VERSION}/worker.mjs`,
      `/runner/${PYODIDE_VERSION}/WORKER.MJS`,
    ]) {
      const response = await request.get(address, { maxRedirects: 0 });
      expect(response.status(), address).toBe(404);
      expect(response.headers()["x-frame-options"], address).toBe("DENY");
      expect(response.headers()["x-content-type-options"], address).toBe("nosniff");
    }
  });

  test("copying Pyodide's files leaves the working tree as it was", () => {
    const status = execFileSync("git", ["status", "--porcelain", "--", "public", "scripts"], {
      cwd: root,
      encoding: "utf8",
    });
    expect(status.split("\n").filter((line) => line.includes("pyodide/"))).toEqual([]);
    const ignored = execFileSync("git", ["check-ignore", `public/pyodide/${PYODIDE_VERSION}`], {
      cwd: root,
      encoding: "utf8",
    });
    expect(ignored.trim()).toBe(`public/pyodide/${PYODIDE_VERSION}`);
  });
});

test.describe("one build, promoted", () => {
  // Needs the production build: the dev server has none to start a second server from.
  test.skip(!process.env.CI, "runs against the production build only (CI=1)");

  test("started as production with another origin: the policy names that origin, and /dev/runner is 404", async ({
    baseURL,
  }, testInfo) => {
    test.setTimeout(120_000);
    const port = Number(new URL(baseURL ?? "").port) + 50 + testInfo.parallelIndex;
    const promoted = "https://promoted.example.test";
    const server = spawn(
      process.execPath,
      [path.join(root, "node_modules/next/dist/bin/next"), "start", "-p", String(port)],
      {
        cwd: root,
        stdio: "ignore",
        env: {
          ...process.env,
          APP_ENV: "production",
          APP_ORIGIN: promoted,
          AUTH_URL: promoted,
          PORT: String(port),
          MAGIC_LINK_DIR: "",
          TEST_NOW: "",
          CONTENT_DIR: "",
        },
      },
    );
    const at = `http://localhost:${port}`;
    try {
      await expect
        .poll(
          () =>
            fetch(`${at}/api/health`).then(
              (r) => r.status,
              () => 0,
            ),
          { timeout: 60_000 },
        )
        .toBe(200);

      // The build was made for baseURL's origin; the header shows the one it was started with.
      const worker = await fetch(`${at}${WORKER_URL}`, { redirect: "manual" });
      expect(worker.status).toBe(200);
      expect(worker.headers.get("content-security-policy")).toBe(policy(promoted));
      expect(worker.headers.get("content-security-policy")).not.toContain("localhost");

      // A Host header the site does not own changes nothing either.
      const forged = await fetch(`${at}${WORKER_URL}`, {
        redirect: "manual",
        headers: { "X-Forwarded-Host": "evil.example.test", Forwarded: "host=evil.example.test" },
      });
      expect(forged.headers.get("content-security-policy")).toBe(policy(promoted));

      for (const locale of ["en", "ru", "uz"]) {
        const page = await fetch(`${at}/${locale}/dev/runner`, { redirect: "manual" });
        expect(page.status, locale).toBe(404);
        const html = await page.text();
        expect(html, locale).not.toContain(WORKER_URL);
        expect(html, locale).not.toContain("__run_job");
      }
    } finally {
      server.kill("SIGTERM");
      await new Promise((resolve) => server.once("exit", resolve));
    }
  });
});
