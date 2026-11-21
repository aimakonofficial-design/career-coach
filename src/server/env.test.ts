import { afterEach, describe, expect, it, vi } from "vitest";
import { isLocalStage, parseEnv } from "./env";

const local = { DATABASE_URL: "postgresql://x", APP_ENV: "development" };
const production = {
  DATABASE_URL: "postgresql://x",
  APP_ENV: "production",
  APP_ORIGIN: "https://app.example.test",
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
      expect(() => parseEnv({ ...source, APP_ORIGIN: " " })).toThrow(/APP_ORIGIN: is required/);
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
    expect(() => parseEnv({ ...local, PORT: "3000/x" })).toThrow(/PORT/);
  });

  it("an explicit value wins over the defaults, and may be http locally", () => {
    const env = parseEnv({ ...local, PORT: "3200", APP_ORIGIN: "http://127.0.0.1:4000" });
    expect(env.APP_ORIGIN).toBe("http://127.0.0.1:4000");
  });
});

describe("AUTH_URL", () => {
  it("must be a URL", () => {
    expect(() => parseEnv({ ...production, AUTH_URL: "app.example.test" })).toThrow(/AUTH_URL/);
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

  it("may carry a path, and is optional", () => {
    const env = parseEnv({ ...production, AUTH_URL: "https://app.example.test/api/auth" });
    expect(env.AUTH_URL).toBe("https://app.example.test/api/auth");
    expect(parseEnv({ ...production }).AUTH_URL).toBeUndefined();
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

  it("fails on an unknown name and names it", () => {
    expect(() => parseEnv({ ...local, FEATURE_FLAGS: "course-locks,course-lock" })).toThrow(
      /FEATURE_FLAGS: unknown flag "course-lock"/,
    );
    expect(() => parseEnv({ ...local, FEATURE_FLAGS: "Course-Locks" })).toThrow(/"Course-Locks"/);
  });
});

describe("test-only variables", () => {
  const only = { TEST_NOW: "2026-11-21T10:00:00Z", CONTENT_DIR: "tests/fixtures/content" };

  it("are honoured on development and test", () => {
    for (const APP_ENV of ["development", "test"]) {
      const env = parseEnv({ ...local, APP_ENV, ...only });
      expect(env.TEST_NOW?.toISOString()).toBe("2026-11-21T10:00:00.000Z");
      expect(env.CONTENT_DIR).toBe("tests/fixtures/content");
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
        'Invalid environment: FEATURE_FLAGS: unknown flag "no-such-flag"',
      );
      expect(exit.mock.calls).toEqual([[1]]);
      expect(printed.mock.calls).toEqual([
        ['Invalid environment: FEATURE_FLAGS: unknown flag "no-such-flag"'],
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
});
