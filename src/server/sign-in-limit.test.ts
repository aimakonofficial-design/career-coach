import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

// The wiring's collaborators: no database, no email and no Sentry in a unit test.
const wired = vi.hoisted(() => ({
  hit: vi.fn(),
  sweep: vi.fn(),
  captureMessage: vi.fn(),
  sendMagicLink: vi.fn(async () => undefined),
  env: {} as Record<string, unknown>,
}));
vi.mock("./env", async (original) => ({
  ...(await original<typeof import("./env")>()),
  getEnv: () => wired.env,
}));
vi.mock("./repositories/sign-in-attempts", () => ({
  signInAttemptsRepo: () => ({ hit: wired.hit, sweep: wired.sweep }),
}));
vi.mock("@sentry/nextjs", () => ({ captureMessage: wired.captureMessage }));
// What Auth.js's Prisma adapter asks of the database on the way to an email.
vi.mock("./db", () => ({
  db: {
    user: { findUnique: async () => null },
    verificationToken: { create: async ({ data }: { data: unknown }) => data },
  },
}));
vi.mock("./magic-link", () => ({ sendMagicLink: wired.sendMagicLink }));
import { SIGN_IN_LIMIT_DEFAULTS } from "./env";
import {
  clientAddress,
  isSignInLimited,
  limitSignIn,
  signInLimit,
  SignInLimited,
  refusalOf,
  signInFailed,
  type SignInLimitDeps,
} from "./sign-in-limit";

const KEY = "placeholder-sign-in-limit-key-for-tests-only";
const at = new Date("2026-11-24T09:07:42.500Z");
const hmac = (text: string) => createHmac("sha256", KEY).update(text).digest("hex");

/** An in-memory stand-in for the repository: counts per kind, key and window. */
function setup(overrides: Partial<SignInLimitDeps> = {}) {
  const counts = new Map<string, number>();
  const hits: { kind: string; keyHash: string; windowSeconds: number }[] = [];
  const hit = vi.fn(
    async (
      kind: "address" | "ip" | "global",
      keyHash: string,
      limit: number,
      windowSeconds: number,
      when: Date,
    ) => {
      hits.push({ kind, keyHash, windowSeconds });
      const windowMs = windowSeconds * 1000;
      const start = Math.floor(when.getTime() / windowMs) * windowMs;
      const id = `${kind}/${keyHash}/${windowSeconds}/${start}`;
      const count = (counts.get(id) ?? 0) + 1;
      counts.set(id, count);
      return { allowed: count <= limit, count, retryAt: new Date(start + windowMs) };
    },
  );
  const report = vi.fn();
  const sweep = vi.fn(async (...[]: [Date]) => undefined);
  const deps: SignInLimitDeps = {
    hit,
    sweep,
    key: KEY,
    limits: { ...SIGN_IN_LIMIT_DEFAULTS },
    ipHeader: "x-client-test",
    reportShared: false,
    now: () => at,
    report,
    ...overrides,
  };
  return { deps, hits, hit, report, sweep };
}

const from = (ip?: string) => new Headers(ip === undefined ? {} : { "x-client-test": ip });

async function refusal(promise: Promise<unknown>): Promise<SignInLimited> {
  const error: unknown = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!isSignInLimited(error)) throw new Error("expected a SignInLimited refusal");
  return error;
}

describe("limitSignIn", () => {
  it("stores only keyed hashes: never the address, the IP, or a plain hash of either", async () => {
    const { deps, hits, sweep } = setup();
    await limitSignIn("someone@example.test", from("203.0.113.7"), deps);
    // Client address, then the site, then the address; the day-old rows are swept once.
    expect(hits.map((h) => h.kind)).toEqual(["ip", "global", "address", "address"]);
    expect(sweep.mock.calls).toEqual([[at]]);
    for (const { keyHash } of hits) {
      expect(keyHash).toMatch(/^[0-9a-f]{64}$/);
      expect(keyHash).not.toContain("someone");
    }
    // Each key is an HMAC under the key, and the two address windows have keys of their own.
    expect(hits.map((h) => h.keyHash)).toEqual([
      hmac("ip\u0000203.0.113.7"),
      hmac("global\u0000"),
      hmac("address-15m\u0000someone@example.test"),
      hmac("address-day\u0000someone@example.test"),
    ]);
    expect(hits.map((h) => h.windowSeconds)).toEqual([3600, 3600, 900, 86_400]);
  });

  it("per address: the fourth in 15 minutes is dropped without a word, and so is the eleventh in a day", async () => {
    const { deps, report } = setup();
    const results = [];
    for (let i = 0; i < 4; i++) {
      results.push(await limitSignIn("a@example.test", from(`198.51.100.${i}`), deps));
    }
    expect(results).toEqual(["send", "send", "send", "drop"]);
    // Another address is not affected.
    expect(await limitSignIn("b@example.test", from("198.51.100.9"), deps)).toBe("send");

    let clock = new Date("2026-11-24T00:00:00Z");
    const day = setup({ now: () => clock });
    const daily = [];
    for (let i = 0; i < 11; i++) {
      clock = new Date(Date.UTC(2026, 10, 24, i)); // one an hour: the 15-minute limit never bites
      daily.push(await limitSignIn("c@example.test", from(`198.51.100.${i}`), day.deps));
    }
    expect(daily.filter((r) => r === "send")).toHaveLength(10);
    expect(daily[10]).toBe("drop");
    expect(report).not.toHaveBeenCalled();
  });

  it("per client address: the eleventh in an hour is refused with the time the window ends, and counts nothing else", async () => {
    const { deps, hits } = setup();
    for (let i = 0; i < 10; i++) {
      expect(await limitSignIn(`u${i}@example.test`, from("203.0.113.7"), deps)).toBe("send");
    }
    hits.length = 0;
    const refused = await refusal(limitSignIn("u10@example.test", from("203.0.113.7"), deps));
    expect(refused.scope).toBe("ip");
    expect(refused.retryAt.toISOString()).toBe("2026-11-24T10:00:00.000Z");
    // Neither the message nor the error holds the address or the IP.
    expect(JSON.stringify({ ...refused, message: refused.message })).not.toMatch(/203\.0|u10/);
    // The refusal did not count against the address or the site.
    expect(hits.map((h) => h.kind)).toEqual(["ip"]);
    // Another client address is still accepted.
    expect(await limitSignIn("u11@example.test", from("203.0.113.8"), deps)).toBe("send");
  });

  it("whole site: over the hourly count the refusal names no network, counts no address, and Sentry hears of it once a window", async () => {
    const { deps, report, hits } = setup({
      limits: { ...SIGN_IN_LIMIT_DEFAULTS, "global-hour": 2 },
    });
    await limitSignIn("g1@example.test", from("192.0.2.1"), deps);
    await limitSignIn("g2@example.test", from("192.0.2.2"), deps);
    hits.length = 0;
    const first = await refusal(limitSignIn("g3@example.test", from("192.0.2.3"), deps));
    const second = await refusal(limitSignIn("g4@example.test", from("192.0.2.4"), deps));
    expect([first.scope, second.scope]).toEqual(["global", "global"]);
    expect(first.retryAt.toISOString()).toBe("2026-11-24T10:00:00.000Z");
    expect(hits.map((h) => h.kind)).toEqual(["ip", "global", "ip", "global"]);
    expect(report).toHaveBeenCalledTimes(1);
    expect(String(report.mock.calls[0]?.[0])).not.toMatch(/@|192\.0/);
  });

  it("site exhausted: a limited and an unlimited address get the same answer", async () => {
    const { deps } = setup({
      limits: { ...SIGN_IN_LIMIT_DEFAULTS, "address-15m": 1, "global-hour": 3 },
    });
    expect(await limitSignIn("limited@example.test", from("192.0.2.1"), deps)).toBe("send");
    expect(await limitSignIn("limited@example.test", from("192.0.2.2"), deps)).toBe("drop");
    expect(await limitSignIn("other@example.test", from("192.0.2.3"), deps)).toBe("send");
    const limited = await refusal(limitSignIn("limited@example.test", from("192.0.2.4"), deps));
    const fresh = await refusal(limitSignIn("fresh@example.test", from("192.0.2.5"), deps));
    expect([limited.scope, limited.retryAt]).toEqual([fresh.scope, fresh.retryAt]);
    expect(limited.message).toBe(fresh.message);
  });

  it("a dropped email has used the site's allowance; a limited address is never refused visibly while the site has room", async () => {
    const { deps, hits } = setup({ limits: { ...SIGN_IN_LIMIT_DEFAULTS, "address-15m": 1 } });
    await limitSignIn("d@example.test", from("192.0.2.1"), deps);
    hits.length = 0;
    expect(await limitSignIn("d@example.test", from("192.0.2.2"), deps)).toBe("drop");
    expect(hits.map((h) => h.kind)).toEqual(["ip", "global", "address", "address"]);
  });

  it("a silently dropped request counts against the client address exactly as a sent one", async () => {
    // Issue #109: if a drop did not count, a client could tell a limited address from a
    // free one by when it is itself refused.
    const { deps } = setup();
    for (let i = 0; i < 3; i++) await limitSignIn("held@example.test", from(`192.0.2.${i}`), deps);
    const answers = [];
    for (let i = 0; i < 10; i++) {
      answers.push(await limitSignIn("held@example.test", from("203.0.113.70"), deps));
    }
    expect(answers).toEqual(Array<string>(10).fill("drop"));
    const refused = await refusal(limitSignIn("fresh@example.test", from("203.0.113.70"), deps));
    expect(refused.scope).toBe("ip");
  });

  it("a value that is not one address counts in the shared bucket, and Sentry hears of it once a window", async () => {
    const { deps, hits, report } = setup({ reportShared: true });
    const shared = hmac("ip\u0000");
    // The first, the one reported, has no digit: the message must not carry the value.
    const values = [
      "garbage",
      "1.2.3.4:5555",
      "[2001:db8::1]:443",
      "203.0.113.7, 198.51.100.1",
      "",
    ];
    for (const [i, value] of values.entries()) {
      await limitSignIn(`s${i}@example.test`, from(value), deps);
    }
    // The header twice reaches the server as one list.
    const twice = new Headers([
      ["x-client-test", "203.0.113.7"],
      ["x-client-test", "198.51.100.1"],
    ]);
    await limitSignIn("s9@example.test", twice, deps);
    await limitSignIn("s10@example.test", from(), deps);
    const ipKeys = hits.filter((h) => h.kind === "ip").map((h) => h.keyHash);
    expect(ipKeys).toEqual(Array<string>(7).fill(shared));
    expect(report.mock.calls).toEqual([
      ["Sign-in emails: a request without one client address was counted in the shared bucket"],
    ]);
    expect(String(report.mock.calls[0]?.[0])).not.toContain("garbage");

    // A bare IPv4 or IPv6 address is a bucket of its own, and says nothing to Sentry.
    hits.length = 0;
    await limitSignIn("b1@example.test", from("203.0.113.7"), deps);
    await limitSignIn("b2@example.test", from("2001:db8:1:2::9"), deps);
    expect(hits.filter((h) => h.kind === "ip").map((h) => h.keyHash)).toEqual([
      hmac("ip\u0000203.0.113.7"),
      hmac("ip\u00002001:db8:1:2::/64"),
    ]);
    expect(report).toHaveBeenCalledTimes(1);

    // The next window reports again; development and test never do.
    let clock = at;
    const next = setup({ reportShared: true, now: () => clock });
    await limitSignIn("w1@example.test", from("x"), next.deps);
    clock = new Date(at.getTime() + 3600_000);
    await limitSignIn("w2@example.test", from("x"), next.deps);
    await limitSignIn("w3@example.test", from("x"), next.deps);
    expect(next.report).toHaveBeenCalledTimes(2);
    const quiet = setup({ reportShared: false });
    await limitSignIn("q@example.test", from("x"), quiet.deps);
    expect(quiet.report).not.toHaveBeenCalled();
  });

  it("without the header, or with no header configured, every request shares one bucket", async () => {
    for (const deps of [setup().deps, setup({ ipHeader: undefined }).deps]) {
      for (let i = 0; i < 10; i++) await limitSignIn(`n${i}@example.test`, from(), deps);
      const refused = await refusal(limitSignIn("n10@example.test", from(" "), deps));
      expect(refused.scope).toBe("ip");
    }
  });

  it("a failing count refuses to send: the error reaches the caller", async () => {
    const { deps } = setup({
      hit: vi.fn(async () => {
        throw new Error("database down");
      }),
    });
    await expect(limitSignIn("e@example.test", from("192.0.2.1"), deps)).rejects.toThrow(
      "database down",
    );
  });
});

describe("refusalOf", () => {
  const now = new Date("2099-11-24T09:00:00Z");
  const query = (until: unknown, more: Record<string, unknown> = {}) =>
    ({ error: "limited", scope: "ip", until, ...more }) as Record<string, string>;

  it("accepts exactly what the action writes: an ISO instant from now to an hour ahead", () => {
    for (const until of ["2099-11-24T10:00:00.000Z", "2099-11-24T09:00:00.000Z"]) {
      expect(refusalOf(query(until), now)).toEqual({ scope: "ip", until });
    }
    expect(refusalOf(query("2099-11-24T09:30:00.000Z", { scope: "global" }), now)).toEqual({
      scope: "global",
      until: "2099-11-24T09:30:00.000Z",
    });
  });

  it("anything else shows the generic alert", () => {
    for (const until of [
      "2099-11-24T10:00:00.001Z",
      "2099-11-24T08:59:59.999Z",
      "2099-11-24T10:00:00Z",
      "2099-11-24T10:00:00.000+00:00",
      "Tue, 24 Nov 2099 10:00:00 GMT",
      "2099-11-24",
      "x",
      "",
      undefined,
      ["2099-11-24T10:00:00.000Z"],
    ]) {
      expect(refusalOf(query(until), now), String(until)).toBeNull();
    }
    expect(refusalOf(query("2099-11-24T10:00:00.000Z", { scope: "address" }), now)).toBeNull();
    expect(refusalOf(query("2099-11-24T10:00:00.000Z", { error: "send" }), now)).toBeNull();
  });
});

describe("signInFailed", () => {
  it("is true when the address Auth.js answered names an error, or is not an address at all", () => {
    expect(signInFailed("http://localhost:3601/sign-in?error=Configuration")).toBe(true);
    expect(signInFailed("/sign-in?error=AccessDenied")).toBe(true);
    expect(signInFailed(undefined)).toBe(true);
    expect(signInFailed("http://localhost:3601/check-email?provider=resend&type=email")).toBe(
      false,
    );
    expect(signInFailed("http://localhost:3601/api/auth/verify-request?provider=resend")).toBe(
      false,
    );
  });
});

describe("clientAddress", () => {
  it("counts IPv6 addresses by their /64, and an IPv4-mapped address as IPv4", () => {
    expect(clientAddress("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2::/64");
    expect(clientAddress("2001:DB8:1:2::ffff")).toBe("2001:db8:1:2::/64");
    expect(clientAddress("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(clientAddress("::1")).toBe("0:0:0:0::/64");
    expect(clientAddress("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
    expect(clientAddress("::ffff:203.0.113.7")).toBe("203.0.113.7");
    // The same mapped address in hex is the same client as the dotted form.
    expect(clientAddress("::ffff:cb00:7107")).toBe("203.0.113.7");
    expect(clientAddress("::ffff:102:304")).toBe("1.2.3.4");
    expect(clientAddress("::FFFF:C000:201")).toBe("192.0.2.1");
    expect(clientAddress("0:0:0:0:0:ffff:c000:201")).toBe("192.0.2.1");
    // ffff elsewhere is not a mapped address.
    expect(clientAddress("::ffff:0:102:304")).toBe("0:0:0:0::/64");
    expect(clientAddress("ffff::102:304")).toBe("ffff:0:0:0::/64");
    expect(clientAddress("::1:ffff:102:304")).toBe("0:0:0:0::/64");
    expect(clientAddress("2001:db8:1:2:3:4:192.0.2.1")).toBe("2001:db8:1:2::/64");
  });

  it("takes exactly one IPv4 or IPv6 address, trimmed; anything else is the shared bucket", () => {
    expect(clientAddress(" 203.0.113.7 ")).toBe("203.0.113.7");
    expect(clientAddress("2001:db8::7")).toBe("2001:db8:0:0::/64");
    for (const value of [
      null,
      "",
      " ",
      "203.0.113.7, 198.51.100.1", // a list: never split, no entry used
      "203.0.113.7,198.51.100.1",
      "2001:db8::1, 203.0.113.7",
      "1.2.3.4:5555", // a port
      "[2001:db8::1]:443",
      "[2001:db8::1]", // brackets
      "e2e-run-abc",
      "unknown",
      "01.2.3.4",
      "203.0.113.256",
    ]) {
      expect(clientAddress(value), String(value)).toBe("");
    }
  });
});

describe("SignInLimited", () => {
  it("is an Auth.js error, so a server action's signIn() rethrows it", async () => {
    const { AuthError } = await import("next-auth");
    const error = new SignInLimited("ip", at);
    expect(error).toBeInstanceOf(AuthError);
    expect(isSignInLimited(error)).toBe(true);
    expect(isSignInLimited(new Error("x"))).toBe(false);
  });
});

describe("signInLimit, wired to the server", () => {
  it("counts with the configured key, header, counts and clock, and reports to Sentry", async () => {
    wired.env = {
      SIGN_IN_LIMIT_KEY: KEY,
      CLIENT_IP_HEADER: "x-client-test",
      SIGN_IN_LIMITS: { ...SIGN_IN_LIMIT_DEFAULTS, "global-hour": 1 },
      TEST_NOW: at,
    };
    let sent = 0;
    wired.hit.mockImplementation(async (kind: string) => {
      const count = kind === "global" ? ++sent : 1;
      return { allowed: count <= 1, count, retryAt: at };
    });
    expect(await signInLimit({} as never, "w@example.test", from("192.0.2.9"))).toBe("send");
    expect(wired.hit.mock.calls[0]).toEqual(["ip", hmac("ip\u0000192.0.2.9"), 10, 3600, at]);
    expect(
      (await refusal(signInLimit({} as never, "w2@example.test", from("192.0.2.9")))).scope,
    ).toBe("global");
    expect(wired.captureMessage).toHaveBeenCalledWith(
      "Sign-in emails: the site's hourly limit was reached",
      "warning",
    );
  });

  it("tells Sentry of a value that is not one address on staging and production, never on development and test", async () => {
    for (const [APP_ENV, reports] of [
      ["staging", 1],
      ["production", 1],
      ["development", 0],
      ["test", 0],
    ] as const) {
      wired.env = {
        APP_ENV,
        SIGN_IN_LIMIT_KEY: KEY,
        CLIENT_IP_HEADER: "x-client-test",
        SIGN_IN_LIMITS: { ...SIGN_IN_LIMIT_DEFAULTS },
      };
      wired.hit.mockReset();
      wired.hit.mockResolvedValue({ allowed: true, count: 1, retryAt: at });
      wired.captureMessage.mockClear();
      await signInLimit({} as never, "r@example.test", from("1.2.3.4:5555"));
      expect(wired.captureMessage, APP_ENV).toHaveBeenCalledTimes(reports);
    }
    expect(wired.captureMessage).not.toHaveBeenCalled();
  });

  it("without SIGN_IN_LIMIT_KEY (development and test only) hashes with one random key per process", async () => {
    wired.env = { SIGN_IN_LIMITS: { ...SIGN_IN_LIMIT_DEFAULTS } };
    wired.hit.mockReset();
    wired.hit.mockResolvedValue({ allowed: true, count: 1, retryAt: at });
    await signInLimit({} as never, "k@example.test", from());
    await signInLimit({} as never, "k@example.test", from());
    const [first, , , , second] = wired.hit.mock.calls.map((call) => call[1] as string);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(first).not.toBe(hmac("ip\u0000"));
    expect(second).toBe(first);
  });
});

describe("Auth.js's email sign-in, in front of the limit", () => {
  /** Asks Auth.js's own endpoint for an email to `email`, with a valid CSRF token. */
  async function ask(email: string) {
    const { handlers } = await import("./auth");
    const { NextRequest } = await import("next/server");
    const base = "http://localhost:3999/api/auth";
    const csrf = await handlers.GET(new NextRequest(`${base}/csrf`));
    const { csrfToken } = (await csrf.json()) as { csrfToken: string };
    const cookie = csrf.headers
      .getSetCookie()
      .map((line) => line.split(";")[0])
      .join("; ");
    const body = new URLSearchParams({ csrfToken, email, callbackUrl: "/en" });
    const answer = await handlers.POST(
      new NextRequest(`${base}/signin/resend`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          cookie,
          "x-client-test": "192.0.2.50",
        },
        body,
      }),
    );
    return answer.headers.get("location") ?? "";
  }

  it("a malformed address never reaches the limiter: no count and no sweep (issue #109)", async () => {
    vi.stubEnv("AUTH_SECRET", "unit-test-secret-not-used-anywhere-else");
    wired.env = {
      APP_ENV: "test",
      SIGN_IN_LIMIT_KEY: KEY,
      CLIENT_IP_HEADER: "x-client-test",
      SIGN_IN_LIMITS: { ...SIGN_IN_LIMIT_DEFAULTS },
    };
    wired.hit.mockReset();
    wired.hit.mockResolvedValue({ allowed: true, count: 1, retryAt: at });
    wired.sweep.mockReset();
    wired.sendMagicLink.mockClear();

    for (const bad of ["two@@example.test", "no-at-sign", '"q"@example.test', "a@", "@b"]) {
      expect(await ask(bad), bad).toMatch(/\/sign-in\?error=/);
    }
    expect(wired.hit).not.toHaveBeenCalled();
    expect(wired.sweep).not.toHaveBeenCalled();
    expect(wired.sendMagicLink).not.toHaveBeenCalled();

    // The same request with a well-formed address is counted and sent: the path is real.
    expect(await ask("well-formed@example.test")).toMatch(/\/verify-request\?/);
    expect(wired.sweep).toHaveBeenCalledTimes(1);
    expect(wired.hit.mock.calls.map((call) => call[0])).toEqual([
      "ip",
      "global",
      "address",
      "address",
    ]);
    expect(wired.hit.mock.calls[0]?.[1]).toBe(hmac("ip\u0000192.0.2.50"));
    expect(wired.sendMagicLink).toHaveBeenCalledTimes(1);
    vi.unstubAllEnvs();
  });
});
