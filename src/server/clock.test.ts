import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.useRealTimers();
});

async function clockWith(env: Record<string, string>) {
  vi.resetModules();
  vi.stubEnv("DATABASE_URL", "postgresql://x");
  vi.stubEnv("APP_ENV", "test");
  vi.stubEnv("APP_ORIGIN", "");
  vi.stubEnv("AUTH_URL", "");
  vi.stubEnv("TEST_NOW", "");
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  return import("./clock");
}

describe("now", () => {
  it("is the real time when TEST_NOW is unset", async () => {
    vi.useFakeTimers({ now: new Date("2027-01-02T03:04:05Z") });
    const { now } = await clockWith({});
    expect(now().toISOString()).toBe("2027-01-02T03:04:05.000Z");
    vi.setSystemTime(new Date("2027-01-02T03:04:06Z"));
    expect(now().toISOString()).toBe("2027-01-02T03:04:06.000Z");
  });

  it("is TEST_NOW when set, on development and test", async () => {
    for (const APP_ENV of ["development", "test"]) {
      const { now } = await clockWith({ APP_ENV, TEST_NOW: "2026-11-21T10:00:00Z" });
      expect(now().toISOString()).toBe("2026-11-21T10:00:00.000Z");
    }
  });

  it("hands out a new Date each time, so a caller cannot move the clock", async () => {
    const { now } = await clockWith({ TEST_NOW: "2026-11-21T10:00:00Z" });
    const first = now();
    first.setFullYear(1999);
    expect(now().toISOString()).toBe("2026-11-21T10:00:00.000Z");
  });

  it("cannot be fixed on staging or production: the environment is refused", async () => {
    for (const APP_ENV of ["staging", "production"]) {
      const { now } = await clockWith({
        APP_ENV,
        APP_ORIGIN: "https://app.example.test",
        AUTH_URL: "https://app.example.test",
        TEST_NOW: "2026-11-21T10:00:00Z",
      });
      expect(() => now()).toThrow(/TEST_NOW: is allowed only/);
    }
  });
});
