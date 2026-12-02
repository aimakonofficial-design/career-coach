import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Client } from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkTestDatabase,
  type DatabaseRule,
  E2E_DATABASE,
  testDatabaseUrl,
  withTestDatabase,
} from "../e2e/database";

const STRICT: DatabaseRule = { name: /^[A-Za-z0-9_]+_(test|ci)$/, refusal: "test or ci only" };

afterEach(() => vi.unstubAllEnvs());

/** A client that answers `current_database()` with `name` and records what it was asked. */
function fakeClient(name: string) {
  const calls: string[] = [];
  const client = {
    connect: async () => void calls.push("connect"),
    end: async () => void calls.push("end"),
    query: async (text: string) => {
      calls.push(text);
      return { rows: [{ name }] };
    },
  };
  return { calls, client: client as unknown as Client };
}

describe("the shared test-database helper (plan 11.2, item LH0)", () => {
  it("lets the journeys use a _dev, _test or _ci database", () => {
    for (const name of ["career_coach_dev", "career_coach_lh0_test", "career_coach_ci"]) {
      const url = `postgresql://u@localhost:5433/${name}`;
      expect(testDatabaseUrl(url)).toBe(url);
    }
  });

  it("refuses any other address, without showing it", () => {
    for (const url of [
      undefined,
      "",
      "not a url",
      "postgresql://u:hunter2@localhost:5433/career_coach",
      "postgresql://u:hunter2@localhost:5433/career_coach_test_old",
      "postgresql://u:hunter2@localhost:5433/x_test?host=production.example.test",
      "https://u:hunter2@localhost:5433/x_test",
    ]) {
      let message = "";
      try {
        testDatabaseUrl(url);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message, String(url)).toBe(E2E_DATABASE.refusal);
      expect(message).not.toContain("hunter2");
    }
  });

  it("never reads the environment by itself: an address not passed is refused", () => {
    vi.stubEnv("DATABASE_URL", "postgresql://u@localhost:5433/career_coach_ci");
    expect(() => testDatabaseUrl(undefined)).toThrow(E2E_DATABASE.refusal);
  });

  it("withTestDatabase refuses when DATABASE_URL is unset, before connecting", async () => {
    vi.stubEnv("DATABASE_URL", undefined);
    expect(process.env.DATABASE_URL).toBeUndefined();
    const connect = vi.fn(() => fakeClient("x_test").client);
    await expect(withTestDatabase(async () => 1, E2E_DATABASE, connect)).rejects.toThrow(
      E2E_DATABASE.refusal,
    );
    expect(connect).not.toHaveBeenCalled();
  });

  it("a stricter rule refuses the development database", () => {
    expect(() => testDatabaseUrl("postgresql://u@localhost:5433/career_coach_dev", STRICT)).toThrow(
      "test or ci only",
    );
    expect(testDatabaseUrl("postgresql://u@localhost:5433/x_ci", STRICT)).toContain("x_ci");
  });

  it("asks the connected database its name and refuses one the rule does not allow", async () => {
    await expect(checkTestDatabase(fakeClient("career_coach").client)).rejects.toThrow(
      E2E_DATABASE.refusal,
    );
    await expect(checkTestDatabase(fakeClient("career_coach_dev").client, STRICT)).rejects.toThrow(
      "test or ci only",
    );
    await expect(checkTestDatabase(fakeClient("x_ci").client, STRICT)).resolves.toBeUndefined();
  });

  it("runs the action only on a database that says it is a test one, and always disconnects", async () => {
    vi.stubEnv("DATABASE_URL", "postgresql://u@localhost:5433/x_test");
    // The address says x_test; the server says otherwise.
    const liar = fakeClient("career_coach");
    const action = vi.fn(async () => "done");
    await expect(withTestDatabase(action, STRICT, () => liar.client)).rejects.toThrow(
      "test or ci only",
    );
    expect(action).not.toHaveBeenCalled();
    expect(liar.calls).toEqual(["connect", "SELECT current_database() AS name", "end"]);

    const honest = fakeClient("x_test");
    expect(await withTestDatabase(action, STRICT, () => honest.client)).toBe("done");
    await expect(
      withTestDatabase(
        async () => {
          throw new Error("action failed");
        },
        STRICT,
        () => honest.client,
      ),
    ).rejects.toThrow("action failed");
    expect(honest.calls.filter((call) => call === "end")).toHaveLength(2);
  });

  it("refuses the address before connecting", async () => {
    vi.stubEnv("DATABASE_URL", "postgresql://u@localhost:5433/career_coach");
    const connect = vi.fn(() => fakeClient("x_test").client);
    await expect(withTestDatabase(async () => 1, STRICT, connect)).rejects.toThrow(
      "test or ci only",
    );
    expect(connect).not.toHaveBeenCalled();
  });

  it("is the only way code in e2e/ and scripts/ci/ reaches the database", () => {
    const root = path.resolve(import.meta.dirname, "..");
    const kinds = /\.([mc]?ts|tsx|[mc]?js)$/;
    const files = ["e2e", "scripts/ci"].flatMap((dir) =>
      readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
        .filter((name) => kinds.test(name))
        .map((name) => path.join(dir, name)),
    );
    expect(files.length).toBeGreaterThan(20);
    const reaching = [
      /(from|require\(|import\()\s*["']pg(\/[^"']*)?["']/,
      /new (Client|Pool)\(/,
      /adapter-pg|generated\/prisma|@prisma\/client|server\/db\b/,
    ];
    const opening = files.filter((file) => {
      const text = readFileSync(path.join(root, file), "utf8");
      return reaching.some((pattern) => pattern.test(text));
    });
    expect(opening).toEqual(["e2e/database.ts"]);
    // Every kind of script file is looked at.
    for (const name of ["a.ts", "a.mts", "a.cts", "a.tsx", "a.js", "a.mjs", "a.cjs"]) {
      expect(kinds.test(name), name).toBe(true);
    }
    // The patterns see each way in.
    for (const line of [
      'import { Client } from "pg";',
      "const pg = require('pg');",
      'const { Pool } = await import("pg");',
      "new Pool({})",
      'import Client from "pg/lib/client";',
      'const pg = require("pg/lib/index.js");',
      'import { PrismaPg } from "@prisma/adapter-pg";',
      'import { db } from "../../src/server/db";',
      'import { PrismaClient } from "@/generated/prisma/client";',
    ]) {
      expect(
        reaching.some((pattern) => pattern.test(line)),
        line,
      ).toBe(true);
    }
  });
});
