import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import setup, { DATABASE_RULE, scratchDatabaseUrl } from "./helpers/test-database";

const root = path.resolve(import.meta.dirname, "..");

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("which database the database tests may use", () => {
  it("accepts a database whose name ends in _test or _ci", () => {
    for (const url of [
      "postgresql://postgres:postgres@localhost:5432/career_coach_ci",
      "postgresql://u@localhost:5432/career_coach_s1_test",
      "postgres://u:p@db.example.test/x_test?schema=public",
    ]) {
      expect(scratchDatabaseUrl(url)).toBe(url);
    }
  });

  it("refuses everything else with an error that names the rule, and never the address", () => {
    for (const url of [
      undefined,
      "",
      "not a url",
      "postgresql://u:hunter2@localhost:5432/career_coach_dev",
      "postgresql://u:hunter2@localhost:5432/career_coach",
      "postgresql://u:hunter2@localhost:5432/career_coach_test_old",
      "postgresql://u:hunter2@localhost:5432/test",
      "postgresql://u:hunter2@localhost:5432/_test/extra",
      "postgresql://u:hunter2@localhost:5432/",
      // The name is right but the connection would go elsewhere.
      "postgresql://u:hunter2@localhost:5432/x_test?host=production.example.test",
      "https://u:hunter2@localhost:5432/x_test",
    ]) {
      let message = "";
      try {
        scratchDatabaseUrl(url);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message, String(url)).toBe(DATABASE_RULE);
      expect(message).toMatch(/ends in _test or _ci/);
      expect(message).not.toContain("hunter2");
    }
  });

  it("never reads the environment by itself: an address that is not passed is refused", () => {
    vi.stubEnv("DATABASE_URL", "postgresql://postgres:postgres@localhost:5432/career_coach_ci");
    expect(() => scratchDatabaseUrl(undefined)).toThrow(DATABASE_RULE);
    expect(scratchDatabaseUrl).toHaveLength(1);
  });

  it("the runner's set-up refuses, instead of skipping: it prints the rule and exits with 1", () => {
    const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
    const printed = vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const url of [
      "postgresql://u:hunter2@localhost:5432/career_coach_dev",
      "postgresql://u:hunter2@localhost:5432/career_coach",
      "",
      undefined,
    ]) {
      exit.mockClear();
      printed.mockClear();
      if (url === undefined) vi.stubEnv("DATABASE_URL", undefined);
      else vi.stubEnv("DATABASE_URL", url);
      setup();
      expect(exit.mock.calls, String(url)).toEqual([[1]]);
      expect(printed.mock.calls).toEqual([[`\n${DATABASE_RULE}\n`]]);
    }
  });

  it("the runner's set-up lets a scratch database through, whatever else is set", () => {
    const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
    for (const name of ["career_coach_ci", "career_coach_s1_test"]) {
      vi.stubEnv("DATABASE_URL", `postgresql://u@localhost:5432/${name}`);
      setup();
    }
    expect(exit).not.toHaveBeenCalled();
  });
});

describe("where the database tests run", () => {
  const read = (file: string) => readFileSync(path.join(root, file), "utf8");

  it("`pnpm test` leaves them out, so the unit run reports nothing skipped", () => {
    expect(read("vitest.config.mts")).toContain('"**/*.db.test.ts"');
    expect(read("vitest.db.config.mts")).toContain("tests/helpers/test-database.ts");
    expect(JSON.parse(read("package.json")).scripts["test:db"]).toBe(
      "vitest run --config vitest.db.config.mts",
    );
    // No switch that turns a database test into a skipped one.
    for (const file of ["src/server/repositories/rate-limit.db.test.ts"]) {
      expect(read(file)).not.toMatch(/skipIf|\.skip\(|RUN_DB_TESTS|\.todo\(/);
    }
  });

  it("CI runs them in the job that has a migrated database, after the migration check", () => {
    const ci = read(".github/workflows/ci.yml");
    const job = ci.slice(ci.indexOf("\n  migrations:"), ci.indexOf("\n  e2e-desktop:"));
    expect(job).toContain("postgres:16-alpine");
    const check = job.indexOf("run: scripts/check-migrations.sh");
    const tests = job.indexOf("run: pnpm test:db");
    expect(check).toBeGreaterThan(0);
    expect(tests).toBeGreaterThan(check);
    expect(ci).toMatch(/DATABASE_URL: \S+\/career_coach_ci\n/);
  });
});
