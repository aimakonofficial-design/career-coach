import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseHostList } from "@/content/host-list";
import { checkLinks, collectLinks, type Fetcher } from "@/content/link-check";
import type { ContentTree, CourseEntry } from "@/content/tree";
import type { CourseSource, LandingSource, ScreenSource } from "@/content/types";
import { formatLinkReport, type LinkReport } from "../scripts/content/check-urls";

/**
 * A local server stands in for the outside world; nothing here leaves the
 * machine. Each path behaves like a kind of site the checker must handle.
 */
let server: Server;
let base: string;
const hits = new Map<string, number>();

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = request.url ?? "/";
    const key = `${request.method} ${path}`;
    hits.set(key, (hits.get(key) ?? 0) + 1);
    const send = (status: number, headers: Record<string, string> = {}) => {
      response.writeHead(status, headers);
      response.end();
    };
    if (path === "/ok") return send(200);
    if (path === "/moved") return send(301, { location: "/ok" });
    if (path === "/loop") return send(302, { location: "/loop" });
    if (path === "/to-mailto") return send(302, { location: "mailto:a@example.test" });
    if (path === "/gone") return send(410);
    if (path === "/missing") return send(404);
    if (path === "/forbidden") return send(403);
    if (path === "/busy") return send(429);
    if (path === "/broken") return send(500);
    if (path === "/no-head") return send(request.method === "HEAD" ? 405 : 200);
    if (path === "/flaky") return send((hits.get(`GET ${path}`) ?? 0) < 2 ? 503 : 200);
    if (path === "/slow") return; // never answers
    send(404);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const noHosts = parseHostList({ hosts: {} });
const fetcher = fetch as unknown as Fetcher;
const check = (paths: string[], options = {}) =>
  checkLinks(
    paths.map((path) => `${base}${path}`),
    noHosts,
    { fetcher, timeoutMs: 400, retries: 2, sleep: async () => {}, ...options },
  ).then((results) => results.map((r) => `${r.url.replace(base, "")} ${r.state} ${r.detail}`));

describe("checkLinks", () => {
  it("tells alive from dead from unverified", async () => {
    expect(
      await check(["/ok", "/moved", "/missing", "/gone", "/forbidden", "/busy", "/broken"]),
    ).toEqual([
      "/ok alive 200",
      "/moved alive 200",
      "/missing dead 404",
      "/gone dead 410",
      "/forbidden unverified 403",
      "/busy unverified 429",
      "/broken unverified 500",
    ]);
  });

  it("falls back to GET when a server rejects HEAD", async () => {
    expect(await check(["/no-head"])).toEqual(["/no-head alive 200"]);
  });

  it("retries a failure that may be temporary, and succeeds when the site recovers", async () => {
    hits.clear();
    expect(await check(["/flaky"])).toEqual(["/flaky alive 200"]);
    expect(hits.get("GET /flaky")).toBe(2);
  });

  it("does not retry a definite answer", async () => {
    hits.clear();
    await check(["/missing", "/forbidden"]);
    expect(hits.get("HEAD /missing")).toBe(1);
    expect(hits.get("GET /forbidden")).toBe(1);
  });

  it("a site that never answers is unverified after the time limit, not dead", async () => {
    expect(await check(["/slow"], { retries: 0, timeoutMs: 150 })).toEqual([
      "/slow unverified timeout",
    ]);
  });

  it("stops following redirects that loop or leave http(s)", async () => {
    expect(await check(["/loop", "/to-mailto"], { retries: 0 })).toEqual([
      "/loop unverified too many redirects",
      "/to-mailto unverified redirects to mailto:",
    ]);
  });

  it("a host that does not exist is dead; a refused connection is unverified", async () => {
    // Network failures are simulated: the test suite makes no outside request, not even DNS.
    const failing: Fetcher = async (url) => {
      const refused = url.includes("refused");
      const cause = refused ? { errors: [{ code: "ECONNREFUSED" }] } : { code: "ENOTFOUND" };
      throw Object.assign(new TypeError("fetch failed"), { cause });
    };
    const results = await checkLinks(
      ["https://no-such-host.example/x", "https://refused.example/x"],
      noHosts,
      { fetcher: failing, retries: 1, sleep: async () => {} },
    );
    expect(results.map((r) => `${r.state} ${r.detail}`)).toEqual([
      "dead host not found",
      "unverified ECONNREFUSED",
    ]);
  });

  it("keeps results in the order asked, with no more than the allowed requests at once", async () => {
    let active = 0;
    let most = 0;
    const perHost = new Map<string, number>();
    let mostPerHost = 0;
    const counting: Fetcher = async (url) => {
      const host = new URL(url).host;
      active += 1;
      perHost.set(host, (perHost.get(host) ?? 0) + 1);
      most = Math.max(most, active);
      mostPerHost = Math.max(mostPerHost, perHost.get(host)!);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      perHost.set(host, perHost.get(host)! - 1);
      return { status: 200, headers: { get: () => null } };
    };
    const urls = Array.from({ length: 40 }, (_, i) => `https://host${i % 5}.example/p${i}`);
    const results = await checkLinks(urls, noHosts, { fetcher: counting, perHost: 2, overall: 6 });
    expect(results.map((r) => r.url)).toEqual(urls);
    expect(most).toBeLessThanOrEqual(6);
    expect(mostPerHost).toBeLessThanOrEqual(2);
    expect(most).toBeGreaterThan(1);
  });

  it("for a listed http exception, says whether the https address works", async () => {
    const list = parseHostList({
      hosts: {
        "old.example.edu": { kind: "free-resource" },
        "new.example.edu": { kind: "free-resource" },
      },
      http_exceptions: { "old.example.edu": "no https", "new.example.edu": "not confirmed" },
    });
    const asked: string[] = [];
    const fake: Fetcher = async (url) => {
      asked.push(url);
      const dead = url.startsWith("https://old.example.edu");
      return { status: dead ? 404 : 200, headers: { get: () => null } };
    };
    const results = await checkLinks(
      ["http://old.example.edu/a", "http://new.example.edu/b", "https://new.example.edu/c"],
      list,
      { fetcher: fake, retries: 0 },
    );
    expect(results).toEqual([
      { url: "http://old.example.edu/a", state: "alive", detail: "200", httpsWorks: false },
      { url: "http://new.example.edu/b", state: "alive", detail: "200", httpsWorks: true },
      { url: "https://new.example.edu/c", state: "alive", detail: "200" },
    ]);
    expect(asked).toContain("https://new.example.edu/b");
  });

  it("an https address that only bounces back to http does not count as working", async () => {
    const list = parseHostList({
      hosts: { "old.example.edu": { kind: "free-resource" } },
      http_exceptions: { "old.example.edu": "no https" },
    });
    const bounce: Fetcher = async (url) =>
      url.startsWith("https://")
        ? { status: 301, headers: { get: () => url.replace("https://", "http://") } }
        : { status: 200, headers: { get: () => null } };
    expect(
      await checkLinks(["http://old.example.edu/a"], list, { fetcher: bounce, retries: 0 }),
    ).toEqual([
      { url: "http://old.example.edu/a", state: "alive", detail: "200", httpsWorks: false },
    ]);
  });

  it("never follows a redirect to this machine or its network", async () => {
    const asked: string[] = [];
    const to =
      (target: string): Fetcher =>
      async (url) => {
        asked.push(url);
        return url.startsWith("https://docs.example.org")
          ? { status: 302, headers: { get: () => target } }
          : { status: 200, headers: { get: () => null } };
      };
    for (const target of [
      "http://169.254.169.254/latest/meta-data/",
      "http://localhost:5432/",
      "http://127.0.0.1/admin",
      "http://[::1]/",
      "http://intranet/",
      "http://db.internal/",
      "http://printer.local/",
    ]) {
      asked.length = 0;
      const results = await checkLinks(["https://docs.example.org/a"], noHosts, {
        fetcher: to(target),
        retries: 0,
      });
      expect(results, target).toEqual([
        {
          url: "https://docs.example.org/a",
          state: "unverified",
          detail: "redirects to a local address",
        },
      ]);
      // Only the listed page itself was requested (once with HEAD, once with GET).
      expect(new Set(asked), target).toEqual(new Set(["https://docs.example.org/a"]));
    }
    // A redirect to another site is followed.
    asked.length = 0;
    const moved = await checkLinks(["https://docs.example.org/a"], noHosts, {
      fetcher: to("https://cdn.example.net/a"),
      retries: 0,
    });
    expect(moved[0]).toMatchObject({ state: "alive" });
    expect(asked).toContain("https://cdn.example.net/a");
  });

  it("cancels the response body: only the status is read", async () => {
    let cancelled = 0;
    const withBody: Fetcher = async () => ({
      status: 200,
      headers: { get: () => null },
      body: { cancel: async () => void (cancelled += 1) },
    });
    await checkLinks(["https://a.example/"], noHosts, { fetcher: withBody });
    expect(cancelled).toBe(1);
  });

  it("sends a plain user agent and no cookies or credentials", async () => {
    let seen: Record<string, string> = {};
    const spy: Fetcher = async (_url, init) => {
      seen = init.headers;
      return { status: 200, headers: { get: () => null } };
    };
    await checkLinks(["https://a.example/"], noHosts, { fetcher: spy });
    expect(Object.keys(seen).sort()).toEqual(["accept", "user-agent"]);
    expect(seen["user-agent"]).toBe(
      "course-link-checker/1.0 (checks that links in course material still work)",
    );
  });
});

describe("collectLinks", () => {
  const list = parseHostList({ hosts: { "docs.python.org": { kind: "free-resource" } } });
  const screen = (concept: string): ScreenSource => ({
    title: "t",
    concept,
    example: null,
    exercise: null,
  });
  const course = {
    deliverables: {
      en: [
        { kind: "read", title: "t", note: "", resources: [["Docs", "https://docs.python.org/3/"]] },
      ],
      ru: [
        { kind: "read", title: "t", note: "", resources: [["Docs", "https://docs.python.org/3/"]] },
      ],
    },
  } as unknown as CourseSource;
  const entry: CourseEntry = {
    id: "w01-a",
    course,
    quiz: {},
    practice: {},
    screens: {
      en: [
        screen(
          '<p><a href="https://docs.python.org/3/library/">lib</a> <a href="#x">in page</a></p>',
        ),
      ],
    },
    lessonHtml: {
      en: '<a href="https://docs.python.org/3/">again</a><a href="https://unlisted.example/">no</a><a href="javascript:x">no</a>',
    },
  };
  const tree: ContentTree = { tracks: [], brokenTracks: 0, courses: [entry], courseIds: ["w01-a"] };

  it("lists each external link once, with every file that uses it, and only links the offline rules accept", () => {
    expect(collectLinks(tree, list)).toEqual([
      {
        url: "https://docs.python.org/3/",
        files: ["courses/w01-a/course.json", "courses/w01-a/lesson.en.html"],
      },
      { url: "https://docs.python.org/3/library/", files: ["courses/w01-a/screens.en.json"] },
    ]);
  });

  it("includes the links in the landing exercise's instructions (plan item LD1)", () => {
    const landing = (href: string): LandingSource => ({
      title: "t",
      instructions: [`<p><a href="${href}">x</a></p>`],
      starter: "s",
      solution: "s",
      tests: "assert True",
    });
    const withLanding: ContentTree = {
      ...tree,
      courses: [],
      landing: {
        en: landing("https://docs.python.org/3/tutorial/"),
        ru: landing("https://docs.python.org/3/tutorial/"),
        uz: landing("https://unlisted.example/"),
      },
    };
    expect(collectLinks(withLanding, list)).toEqual([
      {
        url: "https://docs.python.org/3/tutorial/",
        files: ["landing/exercise.en.json", "landing/exercise.ru.json"],
      },
    ]);
  });
});

describe("formatLinkReport", () => {
  const report: LinkReport = {
    checkedAt: "2026-11-19T00:00:00.000Z",
    counts: { alive: 1, dead: 1, unverified: 1 },
    upgradable: ["http://old.example.edu/a"],
    results: [
      {
        url: "https://a.example/ok",
        state: "alive",
        detail: "200",
        files: ["courses/w01-a/course.json"],
      },
      {
        url: "https://a.example/gone",
        state: "dead",
        detail: "404",
        files: ["courses/w01-a/lesson.en.html", "courses/w01-a/lesson.ru.html"],
      },
      {
        url: "https://b.example/x",
        state: "unverified",
        detail: "403",
        files: ["courses/w02-b/course.json"],
      },
    ],
  };

  it("lists dead links with their files first, then unverified ones, then upgrades, then the totals", () => {
    expect(formatLinkReport(report)).toBe(
      [
        "DEAD: these links are gone and must be replaced:",
        "  https://a.example/gone (404)",
        "      courses/w01-a/lesson.en.html",
        "      courses/w01-a/lesson.ru.html",
        "",
        "Unverified: the site refused or failed; check these by hand if they persist:",
        "  https://b.example/x (403)",
        "      courses/w02-b/course.json",
        "",
        "These http links also work over https and can be upgraded:",
        "  http://old.example.edu/a",
        "",
        "3 links checked · 1 alive · 1 dead · 1 unverified",
        "FAILED: replace the dead links.",
      ].join("\n"),
    );
  });

  it("says OK when nothing is dead", () => {
    const fine = {
      ...report,
      counts: { alive: 3, dead: 0, unverified: 0 },
      upgradable: [],
      results: [],
    };
    expect(formatLinkReport(fine)).toBe(
      "3 links checked · 3 alive · 0 dead · 0 unverified\nOK: no dead links.",
    );
  });
});
