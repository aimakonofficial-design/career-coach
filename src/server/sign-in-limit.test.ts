import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

// The wiring's collaborators: no database and no Sentry in a unit test.
const wired = vi.hoisted(() => ({
  hit: vi.fn(),
  captureMessage: vi.fn(),
  env: {} as Record<string, unknown>,
}));
vi.mock("./env", async (original) => ({
  ...(await original<typeof import("./env")>()),
  getEnv: () => wired.env,
}));
vi.mock("./repositories/sign-in-attempts", () => ({
  signInAttemptsRepo: () => ({ hit: wired.hit }),
}));
vi.mock("@sentry/nextjs", () => ({ captureMessage: wired.captureMessage }));
import { SIGN_IN_LIMIT_DEFAULTS } from "./env";
import {
  clientAddress,
  isSignInLimited,
  limitSignIn,
  signInLimit,
  SignInLimited,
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
  const deps: SignInLimitDeps = {
    hit,
    key: KEY,
    limits: { ...SIGN_IN_LIMIT_DEFAULTS },
    ipHeader: "x-client-test",
    now: () => at,
    report,
    ...overrides,
  };
  return { deps, hits, hit, report };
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
    const { deps, hits } = setup();
    await limitSignIn("someone@example.test", from("203.0.113.7"), deps);
    expect(hits.map((h) => h.kind)).toEqual(["ip", "address", "address", "global"]);
    for (const { keyHash } of hits) {
      expect(keyHash).toMatch(/^[0-9a-f]{64}$/);
      expect(keyHash).not.toContain("someone");
    }
    // Each key is an HMAC under the key, and the two address windows have keys of their own.
    expect(hits.map((h) => h.keyHash)).toEqual([
      hmac("ip\u0000203.0.113.7"),
      hmac("address-15m\u0000someone@example.test"),
      hmac("address-day\u0000someone@example.test"),
      hmac("global\u0000"),
    ]);
    expect(hits.map((h) => h.windowSeconds)).toEqual([3600, 900, 86_400, 3600]);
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

  it("whole site: over the hourly count the refusal names no network, and Sentry hears of it once a window", async () => {
    const { deps, report } = setup({ limits: { ...SIGN_IN_LIMIT_DEFAULTS, "global-hour": 2 } });
    await limitSignIn("g1@example.test", from("192.0.2.1"), deps);
    await limitSignIn("g2@example.test", from("192.0.2.2"), deps);
    const first = await refusal(limitSignIn("g3@example.test", from("192.0.2.3"), deps));
    const second = await refusal(limitSignIn("g4@example.test", from("192.0.2.4"), deps));
    expect([first.scope, second.scope]).toEqual(["global", "global"]);
    expect(first.retryAt.toISOString()).toBe("2026-11-24T10:00:00.000Z");
    expect(report).toHaveBeenCalledTimes(1);
    expect(String(report.mock.calls[0]?.[0])).not.toMatch(/@|192\.0/);
  });

  it("an address already limited is dropped before the site's count, so it never refuses visibly", async () => {
    const { deps, hits } = setup({ limits: { ...SIGN_IN_LIMIT_DEFAULTS, "address-15m": 1 } });
    await limitSignIn("d@example.test", from("192.0.2.1"), deps);
    hits.length = 0;
    expect(await limitSignIn("d@example.test", from("192.0.2.2"), deps)).toBe("drop");
    expect(hits.map((h) => h.kind)).toEqual(["ip", "address", "address"]);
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

describe("clientAddress", () => {
  it("counts IPv6 addresses by their /64, and an IPv4-mapped address as IPv4", () => {
    expect(clientAddress("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2::/64");
    expect(clientAddress("2001:DB8:1:2::ffff")).toBe("2001:db8:1:2::/64");
    expect(clientAddress("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(clientAddress("::1")).toBe("0:0:0:0::/64");
    expect(clientAddress("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
    expect(clientAddress("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(clientAddress("2001:db8:1:2:3:4:192.0.2.1")).toBe("2001:db8:1:2::/64");
  });

  it("keeps anything else as it is, trimmed; nothing at all is the shared bucket", () => {
    expect(clientAddress(" 203.0.113.7 ")).toBe("203.0.113.7");
    expect(clientAddress("e2e-run-abc")).toBe("e2e-run-abc");
    expect(clientAddress(null)).toBe("");
    expect(clientAddress("")).toBe("");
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
