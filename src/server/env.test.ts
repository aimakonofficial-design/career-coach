import { describe, expect, it } from "vitest";
import { isLocalStage, parseEnv } from "./env";

describe("parseEnv", () => {
  it("requires DATABASE_URL and names it in the error", () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
  });

  it("treats empty optional values as unset", () => {
    const env = parseEnv({ DATABASE_URL: "postgresql://x", AUTH_RESEND_KEY: "", EMAIL_FROM: " " });
    expect(env.AUTH_RESEND_KEY).toBeUndefined();
    expect(env.EMAIL_FROM).toBeUndefined();
  });

  it("defaults the stage to production when APP_ENV is unset", () => {
    const env = parseEnv({ DATABASE_URL: "postgresql://x" });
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
});
