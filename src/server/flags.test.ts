import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

/** A fresh copy of the module, so each test parses its own environment. */
async function flagsWith(value: string) {
  vi.resetModules();
  vi.stubEnv("DATABASE_URL", "postgresql://x");
  vi.stubEnv("APP_ENV", "test");
  vi.stubEnv("APP_ORIGIN", "");
  vi.stubEnv("AUTH_URL", "");
  vi.stubEnv("FEATURE_FLAGS", value);
  return import("./flags");
}

describe("isEnabled", () => {
  it("is off for every flag when none is listed", async () => {
    const { isEnabled } = await flagsWith("");
    expect(isEnabled("landing-exercise")).toBe(false);
    expect(isEnabled("course-locks")).toBe(false);
  });

  it("is on for a listed flag and off for the other", async () => {
    const { isEnabled } = await flagsWith(" course-locks ");
    expect(isEnabled("course-locks")).toBe(true);
    expect(isEnabled("landing-exercise")).toBe(false);
  });

  it("is on for both when both are listed", async () => {
    const { isEnabled } = await flagsWith("landing-exercise,course-locks");
    expect(isEnabled("landing-exercise")).toBe(true);
    expect(isEnabled("course-locks")).toBe(true);
  });

  it("an unknown name in the environment fails instead of reading as off", async () => {
    const { isEnabled } = await flagsWith("course-lock");
    expect(() => isEnabled("course-locks")).toThrow(/FEATURE_FLAGS: has an unknown flag/);
  });

  it("accepts only the known names (checked by `pnpm typecheck`)", async () => {
    const { isEnabled } = await flagsWith("");
    // @ts-expect-error: a flag that does not exist must not compile.
    expect(isEnabled("course-lock")).toBe(false);
  });
});
