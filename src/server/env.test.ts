import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isBareOrigin,
  isLocalStage,
  parseEnv,
  SIGN_IN_LIMIT_DEFAULTS,
  TEST_SIGN_IN_LIMIT_KEY,
  TRUSTED_CLIENT_IP_HEADERS,
} from "./env";

const local = { DATABASE_URL: "postgresql://x", APP_ENV: "development" };
const production = {
  DATABASE_URL: "postgresql://x",
  APP_ENV: "production",
  APP_ORIGIN: "https://app.example.test",
  AUTH_URL: "https://app.example.test",
  // Made at run time: no committed value can start staging or production.
  SIGN_IN_LIMIT_KEY: randomBytes(32).toString("hex"),
  CLIENT_IP_HEADER: "x-forwarded-for",
};

describe("parseEnv", () => {
  it("requires DATABASE_URL and names it in the error", () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
  });

  it("treats empty optional values as unset", () => {
    const env = parseEnv({ ...local, AUTH_RESEND_KEY: "", EMAIL_FROM: " " });
    expect(env.AUTH_RESEND_KEY).toBeUndefined();
    expect(env.EMAIL_FROM).toBeUndefined();
  });

  it("defaults the stage to production when APP_ENV is unset", () => {
    const env = parseEnv({ ...production, APP_ENV: undefined });
    expect(env.APP_ENV).toBe("production");
    expect(isLocalStage(env)).toBe(false);
  });

  it("recognises local stages", () => {
    expect(isLocalStage({ APP_ENV: "development" })).toBe(true);
    expect(isLocalStage({ APP_ENV: "test" })).toBe(true);
    expect(isLocalStage({ APP_ENV: "staging" })).toBe(false);
  });

  it("rejects an unknown stage", () => {
    expect(() => parseEnv({ DATABASE_URL: "postgresql://x", APP_ENV: "prod" })).toThrow(/APP_ENV/);
  });

  it("still parses a production environment that has only what it needs", () => {
    const env = parseEnv({ ...production });
    expect(env.APP_ORIGIN).toBe("https://app.example.test");
    expect(env.AUTH_URL).toBe("https://app.example.test");
    expect(env.FEATURE_FLAGS).toEqual([]);
    expect(env.TEST_NOW).toBeUndefined();
    expect(env.CONTENT_DIR).toBeUndefined();
  });
});

describe("APP_ORIGIN", () => {
  it("must be a bare origin: no path, query, trailing slash or any other character", () => {
    for (const bad of [
      "https://app.example.test/",
      "https://app.example.test/lessons",
      "https://app.example.test?x=1",
      "https://app.example.test#top",
      "https://user@app.example.test",
      "https://App.example.test",
      "https://app.example.test:443",
      " https://app.example.test",
      "app.example.test",
      "https://app.example.test 'unsafe-inline'",
      "ftp://app.example.test",
      "null",
    ]) {
      expect(() => parseEnv({ ...production, APP_ORIGIN: bad }), bad).toThrow(
        /^Invalid environment: .*APP_ORIGIN/,
      );
    }
  });

  it("refuses each character that would mean something in a content security policy", () => {
    // A URL parser accepts all of these inside a host; the policy that names the origin
    // would be split by ";" or ",", opened to a keyword by "'" and widened by "*".
    for (const bad of [
      "https://app.example.test;script-src",
      "https://app.example.test;",
      "https://app.example.test,evil.example.test",
      "https://app.example.test'unsafe-inline'",
      "https://*.example.test",
      "https://*",
      "https://app.example.test:*",
      "https://app_example.test",
      "https://app.example.test!",
      "https://app.example.test$",
      "https://app.example.test(x)",
      "https://app.example.test=x",
      "https://app.example.test+x",
      "https://app.example.test~x",
      "https://app.example.test&x",
      'https://app.example.test"x"',
      "https://app.example.test{x}",
      "https://app.example.test`x`",
      "https://\u0430pp.example.test",
      "https://[::1",
      "https://[::1];x",
    ]) {
      expect(isBareOrigin(bad), bad).toBe(false);
      for (const APP_ENV of ["production", "test"]) {
        expect(
          () => parseEnv({ ...production, APP_ENV, APP_ORIGIN: bad, AUTH_URL: bad }),
          bad,
        ).toThrow(
          /^Invalid environment: .*APP_ORIGIN: must be an http\(s\) origin and nothing more/,
        );
      }
    }
    for (const good of [
      "https://app.example.test",
      "https://app-2.example.test:8443",
      "http://localhost:3000",
      "http://127.0.0.1:3000",
      "http://[::1]:3000",
      "https://xn--80ak6aa92e.example.test",
    ]) {
      expect(isBareOrigin(good), good).toBe(true);
      expect(parseEnv({ ...local, APP_ORIGIN: good }).APP_ORIGIN).toBe(good);
    }
  });

  it("must be https on staging and production", () => {
    for (const APP_ENV of ["staging", "production"]) {
      expect(() =>
        parseEnv({ ...production, APP_ENV, APP_ORIGIN: "http://app.example.test" }),
      ).toThrow(/APP_ORIGIN: must be https/);
      expect(parseEnv({ ...production, APP_ENV }).APP_ORIGIN).toBe("https://app.example.test");
    }
  });

  it("is required on staging and production, also when AUTH_URL is set", () => {
    for (const APP_ENV of ["staging", "production", undefined]) {
      const source = { DATABASE_URL: "postgresql://x", APP_ENV };
      expect(() => parseEnv(source)).toThrow(/APP_ORIGIN: is required/);
      expect(() => parseEnv({ ...source, AUTH_URL: "https://app.example.test" })).toThrow(
        /APP_ORIGIN: is required/,
      );
      expect(() => parseEnv({ ...production, APP_ENV, APP_ORIGIN: " " })).toThrow(
        /APP_ORIGIN: is required/,
      );
    }
  });

  it("defaults to AUTH_URL's origin on development and test", () => {
    for (const APP_ENV of ["development", "test"]) {
      const env = parseEnv({ ...local, APP_ENV, AUTH_URL: "http://localhost:3200/api/auth" });
      expect(env.APP_ORIGIN).toBe("http://localhost:3200");
    }
  });

  it("defaults to localhost on PORT, or on 3000, on development and test without AUTH_URL", () => {
    expect(parseEnv({ ...local, APP_ENV: "test" }).APP_ORIGIN).toBe("http://localhost:3000");
    expect(parseEnv({ ...local, PORT: "3200" }).APP_ORIGIN).toBe("http://localhost:3200");
    expect(parseEnv({ ...local, PORT: "" }).APP_ORIGIN).toBe("http://localhost:3000");
    // Port 80 is not written in an origin.
    expect(parseEnv({ ...local, PORT: "80" }).APP_ORIGIN).toBe("http://localhost");
    expect(parseEnv({ ...local, PORT: "65535" }).APP_ORIGIN).toBe("http://localhost:65535");
  });

  it("PORT must be a port number, and the message says so", () => {
    for (const PORT of ["3000/x", "abc", "0", "65536", "99999", "-1", "3000.5", " 3000"]) {
      expect(() => parseEnv({ ...local, PORT }), PORT).toThrow(
        /^Invalid environment: PORT: must be a whole number from 1 to 65535$/,
      );
    }
    // Also when APP_ORIGIN is given and PORT is not needed for anything.
    expect(() => parseEnv({ ...production, PORT: "99999" })).toThrow(/^Invalid environment: PORT/);
  });

  it("an explicit value wins over the defaults, and may be http locally", () => {
    const env = parseEnv({ ...local, PORT: "3200", APP_ORIGIN: "http://127.0.0.1:4000" });
    expect(env.APP_ORIGIN).toBe("http://127.0.0.1:4000");
  });
});

describe("AUTH_URL", () => {
  it("must be an http(s) URL, and the message names AUTH_URL, not APP_ORIGIN", () => {
    for (const AUTH_URL of ["app.example.test", "ws://app.example.test", "ftp://localhost:3000"]) {
      for (const source of [production, local, { ...local, APP_ORIGIN: "http://localhost:3000" }]) {
        let message = "";
        try {
          parseEnv({ ...source, AUTH_URL });
        } catch (error) {
          message = (error as Error).message;
        }
        expect(message, AUTH_URL).toBe("Invalid environment: AUTH_URL: must be an http(s) URL");
      }
    }
  });

  it("is required on staging and production, like APP_ORIGIN", () => {
    for (const APP_ENV of ["staging", "production", undefined]) {
      for (const AUTH_URL of [undefined, "", " "]) {
        expect(() => parseEnv({ ...production, APP_ENV, AUTH_URL })).toThrow(
          /^Invalid environment: AUTH_URL: is required on staging and production$/,
        );
      }
    }
    // Both missing: both are named.
    expect(() => parseEnv({ DATABASE_URL: "postgresql://x" })).toThrow(
      /AUTH_URL: is required.*APP_ORIGIN: is required|APP_ORIGIN: is required.*AUTH_URL: is required/,
    );
  });

  it("is optional on development and test", () => {
    expect(parseEnv({ ...local }).AUTH_URL).toBeUndefined();
    expect(parseEnv({ ...local, APP_ENV: "test", AUTH_URL: "" }).AUTH_URL).toBeUndefined();
  });

  it("must have the same origin as APP_ORIGIN", () => {
    for (const AUTH_URL of [
      "https://other.example.test",
      "http://app.example.test",
      "https://app.example.test:8443",
    ]) {
      expect(() => parseEnv({ ...production, AUTH_URL }), AUTH_URL).toThrow(
        /AUTH_URL: its origin must equal APP_ORIGIN/,
      );
    }
    expect(() =>
      parseEnv({
        ...local,
        APP_ORIGIN: "http://localhost:3000",
        AUTH_URL: "http://localhost:3200",
      }),
    ).toThrow(/AUTH_URL: its origin must equal APP_ORIGIN/);
  });

  it("may carry a path", () => {
    const env = parseEnv({ ...production, AUTH_URL: "https://app.example.test/api/auth" });
    expect(env.AUTH_URL).toBe("https://app.example.test/api/auth");
  });
});

describe("FEATURE_FLAGS", () => {
  it("is empty when unset or empty", () => {
    expect(parseEnv({ ...local }).FEATURE_FLAGS).toEqual([]);
    expect(parseEnv({ ...local, FEATURE_FLAGS: "" }).FEATURE_FLAGS).toEqual([]);
    expect(parseEnv({ ...local, FEATURE_FLAGS: " , " }).FEATURE_FLAGS).toEqual([]);
  });

  it("lists the known names, trimmed and without repeats", () => {
    expect(parseEnv({ ...local, FEATURE_FLAGS: "course-locks" }).FEATURE_FLAGS).toEqual([
      "course-locks",
    ]);
    expect(
      parseEnv({ ...production, FEATURE_FLAGS: " landing-exercise , course-locks,course-locks" })
        .FEATURE_FLAGS,
    ).toEqual(["landing-exercise", "course-locks"]);
  });

  const UNKNOWN =
    "FEATURE_FLAGS: has an unknown flag; the flags are landing-exercise, course-locks";

  it("fails on an unknown name, lists the flags there are, and does not repeat what was typed", () => {
    // A secret pasted into the wrong variable must not reach the start-up log.
    for (const value of ["course-locks,course-lock", "Course-Locks", "sk_live_PASTED_SECRET"]) {
      let message = "";
      try {
        parseEnv({ ...local, FEATURE_FLAGS: value });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message, value).toBe(`Invalid environment: ${UNKNOWN}`);
    }
    // Several unknown names are one finding.
    expect(() => parseEnv({ ...local, FEATURE_FLAGS: "a,b,c" })).toThrow(
      new RegExp(`^Invalid environment: ${UNKNOWN}$`),
    );
  });
});

describe("SIGN_IN_LIMIT_KEY", () => {
  it("is required on staging and production, and at least 32 characters wherever it is set", () => {
    for (const APP_ENV of ["staging", "production", undefined]) {
      expect(() => parseEnv({ ...production, APP_ENV, SIGN_IN_LIMIT_KEY: " " })).toThrow(
        /^Invalid environment: SIGN_IN_LIMIT_KEY: is required on staging and production$/,
      );
    }
    expect(parseEnv({ ...local }).SIGN_IN_LIMIT_KEY).toBeUndefined();
    const short = "x".repeat(31);
    for (const source of [local, production]) {
      let message = "";
      try {
        parseEnv({ ...source, SIGN_IN_LIMIT_KEY: short });
      } catch (error) {
        message = (error as Error).message;
      }
      // The key is a secret: the message never repeats it.
      expect(message).toBe(
        "Invalid environment: SIGN_IN_LIMIT_KEY: must be at least 32 characters",
      );
    }
    for (const APP_ENV of ["staging", "production", undefined]) {
      expect(() =>
        parseEnv({ ...production, APP_ENV, SIGN_IN_LIMIT_KEY: TEST_SIGN_IN_LIMIT_KEY }),
      ).toThrow(
        /^Invalid environment: SIGN_IN_LIMIT_KEY: is the tests' placeholder; generate a key for this stage$/,
      );
    }
    expect(
      parseEnv({ ...local, SIGN_IN_LIMIT_KEY: TEST_SIGN_IN_LIMIT_KEY }).SIGN_IN_LIMIT_KEY,
    ).toBe(TEST_SIGN_IN_LIMIT_KEY);
    expect(parseEnv({ ...local, SIGN_IN_LIMIT_KEY: "y".repeat(32) }).SIGN_IN_LIMIT_KEY).toBe(
      "y".repeat(32),
    );
  });
});

describe("CLIENT_IP_HEADER", () => {
  it("is a header name, kept in lower case; unset means none", () => {
    expect(parseEnv({ ...local }).CLIENT_IP_HEADER).toBeUndefined();
    expect(parseEnv({ ...local, CLIENT_IP_HEADER: "X-E2E-Client" }).CLIENT_IP_HEADER).toBe(
      "x-e2e-client",
    );
    for (const bad of ["x client", "x:y", "x".repeat(65), "x-forwarded-for", "Forwarded"]) {
      expect(() => parseEnv({ ...local, CLIENT_IP_HEADER: bad }), bad).toThrow(
        /^Invalid environment: CLIENT_IP_HEADER: /,
      );
    }
  });
});

describe("CLIENT_IP_HEADER on staging and production (plan 6.1; decision 0018)", () => {
  it("is required there, and only there", () => {
    for (const APP_ENV of ["staging", "production", undefined]) {
      expect(() => parseEnv({ ...production, APP_ENV, CLIENT_IP_HEADER: "" })).toThrow(
        /^Invalid environment: CLIENT_IP_HEADER: is required on staging and production$/,
      );
    }
    expect(parseEnv({ ...local, APP_ENV: "test" }).CLIENT_IP_HEADER).toBeUndefined();
  });

  it("the list holds exactly the header Vercel documents as overwritten, and only it passes there", () => {
    expect(TRUSTED_CLIENT_IP_HEADERS).toEqual(["x-forwarded-for"]);
    for (const APP_ENV of ["staging", "production", undefined]) {
      expect(
        parseEnv({ ...production, APP_ENV, CLIENT_IP_HEADER: "X-Forwarded-For" }).CLIENT_IP_HEADER,
      ).toBe("x-forwarded-for");
      for (const name of [
        "x-real-ip",
        "x-vercel-forwarded-for",
        "forwarded",
        "Forwarded",
        "x-test-only-client-ip",
        "x-e2e-client",
      ]) {
        expect(() => parseEnv({ ...production, APP_ENV, CLIENT_IP_HEADER: name }), name).toThrow(
          /^Invalid environment: CLIENT_IP_HEADER: must be one of the headers this host overwrites: x-forwarded-for$/,
        );
      }
    }
  });

  it("a name that is not a valid header name stops the server there too, listed or not", () => {
    for (const APP_ENV of ["staging", "production", undefined]) {
      for (const bad of [
        "x forwarded for",
        "x-forwarded-for:",
        "x_forwarded_for",
        "x".repeat(65),
      ]) {
        expect(
          () => parseEnv({ ...production, APP_ENV, CLIENT_IP_HEADER: bad }, [bad]),
          bad,
        ).toThrow(
          /^Invalid environment: CLIENT_IP_HEADER: must be the name of one header that the host overwrites/,
        );
      }
    }
  });

  it("development and test take any valid name but never X-Forwarded-For or Forwarded, listed or not", () => {
    for (const APP_ENV of ["development", "test"]) {
      expect(
        parseEnv({ ...local, APP_ENV, CLIENT_IP_HEADER: "x-e2e-client" }).CLIENT_IP_HEADER,
      ).toBe("x-e2e-client");
      for (const name of ["x-forwarded-for", "X-Forwarded-For", "forwarded"]) {
        expect(() => parseEnv({ ...local, APP_ENV, CLIENT_IP_HEADER: name }), name).toThrow(
          /^Invalid environment: CLIENT_IP_HEADER: /,
        );
      }
    }
  });

  it("another list passed to the rule is the one that counts there", () => {
    const listed = ["x-host-client-ip", "x-other-host-ip"];
    expect(
      parseEnv({ ...production, CLIENT_IP_HEADER: "X-Host-Client-IP" }, listed).CLIENT_IP_HEADER,
    ).toBe("x-host-client-ip");
    for (const APP_ENV of ["staging", "production", undefined]) {
      expect(() =>
        parseEnv({ ...production, APP_ENV, CLIENT_IP_HEADER: "x-test-only-client-ip" }, listed),
      ).toThrow(
        /^Invalid environment: CLIENT_IP_HEADER: must be one of the headers this host overwrites: x-host-client-ip, x-other-host-ip$/,
      );
    }
    expect(parseEnv({ ...local, CLIENT_IP_HEADER: "x-e2e-client" }, listed).CLIENT_IP_HEADER).toBe(
      "x-e2e-client",
    );
  });
});

describe("SIGN_IN_LIMITS", () => {
  it("defaults to the plan's numbers (section 6.1)", () => {
    expect(SIGN_IN_LIMIT_DEFAULTS).toEqual({
      "address-15m": 3,
      "address-day": 10,
      "ip-hour": 10,
      "global-hour": 200,
    });
    expect(parseEnv({ ...local }).SIGN_IN_LIMITS).toEqual(SIGN_IN_LIMIT_DEFAULTS);
    expect(parseEnv({ ...local, SIGN_IN_LIMITS: "" }).SIGN_IN_LIMITS).toEqual(
      SIGN_IN_LIMIT_DEFAULTS,
    );
  });

  it("takes some or all counts by name; the rest keep their defaults", () => {
    expect(
      parseEnv({ ...local, SIGN_IN_LIMITS: " ip-hour=1000 , global-hour=100000" }).SIGN_IN_LIMITS,
    ).toEqual({ ...SIGN_IN_LIMIT_DEFAULTS, "ip-hour": 1000, "global-hour": 100000 });
    expect(parseEnv({ ...production, SIGN_IN_LIMITS: "address-15m=1" }).SIGN_IN_LIMITS).toEqual({
      ...SIGN_IN_LIMIT_DEFAULTS,
      "address-15m": 1,
    });
  });

  it("refuses an unknown name, a repeat, or a count that is not a whole number of at least 1, without repeating the text", () => {
    const RULE =
      "Invalid environment: SIGN_IN_LIMITS: must be name=count pairs, separated by commas, each name once (address-15m, address-day, ip-hour, global-hour), each count a whole number of at least 1";
    for (const bad of [
      "ip=10",
      "ip-hour=0",
      "ip-hour=-1",
      "ip-hour=1.5",
      "ip-hour=",
      "ip-hour",
      "ip-hour=10,ip-hour=11",
      "ip-hour=1e3",
      "ip-hour=99999999999",
      "secret_PASTED",
    ]) {
      expect(() => parseEnv({ ...local, SIGN_IN_LIMITS: bad }), bad).toThrow(
        new RegExp(`^${RULE.replace(/[()]/g, "\\$&")}$`),
      );
    }
  });

  it("can never be raised above the defaults on staging and production: the limit is never off", () => {
    for (const APP_ENV of ["staging", "production", undefined]) {
      for (const name of Object.keys(SIGN_IN_LIMIT_DEFAULTS)) {
        expect(() =>
          parseEnv({ ...production, APP_ENV, SIGN_IN_LIMITS: `${name}=100000` }),
        ).toThrow(
          /^Invalid environment: SIGN_IN_LIMITS: may not raise a count above its default on staging and production$/,
        );
      }
    }
  });
});

describe("test-only variables", () => {
  const only = { TEST_NOW: "2026-11-21T10:00:00Z", CONTENT_DIR: ".content-fixture" };

  it("are honoured on development and test", () => {
    for (const APP_ENV of ["development", "test"]) {
      const env = parseEnv({ ...local, APP_ENV, ...only });
      expect(env.TEST_NOW?.toISOString()).toBe("2026-11-21T10:00:00.000Z");
      expect(env.CONTENT_DIR).toBe(".content-fixture");
    }
    expect(
      parseEnv({ ...local, TEST_NOW: "2026-11-21T15:00:00+05:00" }).TEST_NOW?.toISOString(),
    ).toBe("2026-11-21T10:00:00.000Z");
  });

  it("stop a staging or production server, or one with no stage, from starting", () => {
    for (const APP_ENV of ["staging", "production", undefined]) {
      for (const [name, value] of Object.entries(only)) {
        expect(() => parseEnv({ ...production, APP_ENV, [name]: value }), name).toThrow(
          new RegExp(`${name}: is allowed only when APP_ENV is development or test`),
        );
      }
    }
  });

  it("CONTENT_DIR is only the name of a .content-<name> folder in the project: never a path, never .content itself", () => {
    for (const good of [".content-fixture", ".content-e2e-2"]) {
      expect(parseEnv({ ...local, CONTENT_DIR: good }).CONTENT_DIR).toBe(good);
    }
    const RULE =
      "CONTENT_DIR: must name a folder in the project's root: .content- followed by lower-case letters, digits and single hyphens (like .content-fixture)";
    for (const bad of [
      ".content",
      ".content-",
      ".content-fixture/",
      ".content-fixture/../..",
      "../.content-fixture",
      "/tmp/.content-fixture",
      "tests/fixtures/content",
      ".content-Fixture",
      ".content--x",
      ".content-x\\..",
      // Dotted names: a pattern loosened to allow dots would accept these (follow-up 3 of
      // #104); the build's temporary folders are named `.content-fixture.tmp-<n>`.
      ".content-fixture.tmp-1",
      ".content-x.y",
      ".content-x.",
      " .content-x",
      ".content-x\n",
      "sk_live_PASTED_SECRET",
    ]) {
      let message = "";
      try {
        parseEnv({ ...local, APP_ENV: "test", CONTENT_DIR: bad });
      } catch (error) {
        message = (error as Error).message;
      }
      // The value itself is never repeated: only the rule.
      expect(message, JSON.stringify(bad)).toBe(`Invalid environment: ${RULE}`);
    }
  });

  it("TEST_NOW must be an ISO instant with a time zone", () => {
    for (const bad of ["tomorrow", "2026-11-21", "2026-11-21T10:00:00", "1795000000000"]) {
      expect(() => parseEnv({ ...local, TEST_NOW: bad }), bad).toThrow(/TEST_NOW/);
    }
  });
});

describe("start-up", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function instrumentation(env: Record<string, string>) {
    vi.resetModules();
    vi.doMock("@sentry/nextjs", () => ({ init: vi.fn(), captureRequestError: vi.fn() }));
    for (const name of [
      "APP_ORIGIN",
      "AUTH_URL",
      "FEATURE_FLAGS",
      "TEST_NOW",
      "CONTENT_DIR",
      "PORT",
      "SENTRY_DSN",
      "SIGN_IN_LIMIT_KEY",
      "CLIENT_IP_HEADER",
      "SIGN_IN_LIMITS",
    ]) {
      vi.stubEnv(name, "");
    }
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    return import("../instrumentation");
  }

  it("register() stops the process on an invalid environment, with the readable message", async () => {
    const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
    const printed = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { register } = await instrumentation({ ...local, FEATURE_FLAGS: "no-such-flag" });
      await expect(register()).rejects.toThrow(
        "Invalid environment: FEATURE_FLAGS: has an unknown flag; the flags are landing-exercise, course-locks",
      );
      expect(exit.mock.calls).toEqual([[1]]);
      expect(printed.mock.calls).toEqual([
        [
          "Invalid environment: FEATURE_FLAGS: has an unknown flag; the flags are landing-exercise, course-locks",
        ],
      ]);
      const staging = await instrumentation({ ...production, APP_ENV: "staging", TEST_NOW: "x" });
      await expect(staging.register()).rejects.toThrow(/^Invalid environment: .*TEST_NOW/);
      const missing = await instrumentation({ ...production, APP_ORIGIN: "" });
      await expect(missing.register()).rejects.toThrow(/APP_ORIGIN: is required/);
      expect(exit.mock.calls).toEqual([[1], [1], [1]]);
    } finally {
      exit.mockRestore();
      printed.mockRestore();
    }
  });

  it("register() accepts a valid environment and does not exit", async () => {
    const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
    try {
      const { register } = await instrumentation({ ...production });
      await expect(register()).resolves.toBeUndefined();
      expect(exit).not.toHaveBeenCalled();
    } finally {
      exit.mockRestore();
    }
  });

  it("register() leaves the environment alone on the edge runtime, where only the middleware runs", async () => {
    const { register } = await instrumentation({ ...local, FEATURE_FLAGS: "no-such-flag" });
    vi.stubEnv("NEXT_RUNTIME", "edge");
    await expect(register()).resolves.toBeUndefined();
  });
  // Follow-up 7 of #104: a CONTENT_DIR folder that was never compiled stops the start with
  // one line naming the variable and the folder, not a server answering 404 to every course.
  it("register() stops a development or test start whose CONTENT_DIR folder has no manifest, and not one that has it or none", async () => {
    const project = mkdtempSync(path.join(tmpdir(), "content-dir-start-"));
    mkdirSync(path.join(project, ".content-ready"));
    writeFileSync(path.join(project, ".content-ready", "manifest.json"), "{}");
    mkdirSync(path.join(project, ".content-empty"));
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(project);
    const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
    const printed = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      for (const APP_ENV of ["development", "test"]) {
        for (const folder of [".content-missing", ".content-empty"]) {
          const message = `Invalid environment: CONTENT_DIR: the folder ${folder} has no manifest.json; compile it first (pnpm content:build-fixture compiles .content-fixture)`;
          const { register } = await instrumentation({ ...local, APP_ENV, CONTENT_DIR: folder });
          await expect(register()).rejects.toThrow(message);
          expect(printed.mock.calls.at(-1)).toEqual([message]);
        }
      }
      expect(exit.mock.calls).toEqual([[1], [1], [1], [1]]);
      for (const env of [{ CONTENT_DIR: ".content-ready" }, {}] as Record<string, string>[]) {
        const { register } = await instrumentation({ ...local, APP_ENV: "test", ...env });
        await expect(register()).resolves.toBeUndefined();
      }
      expect(exit.mock.calls).toHaveLength(4);
    } finally {
      cwd.mockRestore();
      exit.mockRestore();
      printed.mockRestore();
      rmSync(project, { recursive: true, force: true });
    }
  });
});
