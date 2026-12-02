import { afterEach, describe, expect, it, vi } from "vitest";
import { checkTestDatabase, type Db, testDatabaseUrl } from "../e2e/database";
import {
  createSession,
  removeSession,
  SESSION_DATABASE,
  TRACK,
  withSession,
} from "../scripts/ci/lighthouse-session";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** A database that records every statement and its values, and answers a delete with one row. */
function recordingDb(name = "career_coach_ci") {
  const statements: { text: string; values: unknown[] }[] = [];
  const db = {
    query: async (text: string, values: unknown[] = []) => {
      statements.push({ text, values });
      return { rows: [{ name }], rowCount: 1 };
    },
  } as unknown as Db;
  return { db, statements };
}

describe("the session the lesson page is audited with", () => {
  it("is made only in a database named _test or _ci, by address and once connected", async () => {
    for (const name of ["career_coach_dev", "career_coach", "postgres", "x_test_old"]) {
      const url = `postgresql://u:hunter2@localhost:5432/${name}`;
      expect(() => testDatabaseUrl(url, SESSION_DATABASE), name).toThrow(SESSION_DATABASE.refusal);
      await expect(checkTestDatabase(recordingDb(name).db, SESSION_DATABASE)).rejects.toThrow(
        SESSION_DATABASE.refusal,
      );
    }
    for (const name of ["career_coach_ci", "career_coach_lh0_test"]) {
      expect(testDatabaseUrl(`postgresql://u@localhost:5432/${name}`, SESSION_DATABASE)).toContain(
        name,
      );
    }
  });

  it("is one statement: an e2e learner, enrolled for Course 1, with a session of an hour", async () => {
    const { db, statements } = recordingDb();
    const session = await createSession(db);
    expect(statements).toHaveLength(1);
    const [{ text, values }] = statements as [{ text: string; values: unknown[] }];
    expect(text).toMatch(
      /INSERT INTO users[\s\S]*INSERT INTO enrollments[\s\S]*INSERT INTO sessions/,
    );
    expect(text).toContain("interval '1 hour'");
    expect(session.token).toMatch(/^[0-9a-f]{64}$/);
    expect(values).toEqual([
      session.userId,
      expect.stringMatching(/^e2e-[a-z0-9]+-lesson@example\.test$/),
      TRACK,
      session.token,
    ]);
    // Two sessions never share a token or a learner.
    const other = await createSession(db);
    expect(other.token).not.toBe(session.token);
    expect(other.userId).not.toBe(session.userId);
  });

  it("is removed, with its learner, by the token it was made with", async () => {
    const { db, statements } = recordingDb();
    await removeSession(db, { userId: "e2e-lighthouse-x", token: "t" });
    expect(statements).toEqual([
      { text: "DELETE FROM sessions WHERE session_token = $1", values: ["t"] },
      { text: "DELETE FROM users WHERE id = $1", values: ["e2e-lighthouse-x"] },
    ]);
  });

  it("removes the learner even when the session row is gone or its delete fails", async () => {
    for (const [sessions, why] of [
      [async () => ({ rows: [], rowCount: 0 }), "the session row was gone before the clean-up"],
      [
        async () => {
          throw new Error("connection lost");
        },
        "connection lost",
      ],
    ] as const) {
      const users: unknown[] = [];
      const db = {
        query: async (text: string, values: unknown[]) =>
          text.startsWith("DELETE FROM sessions") ? sessions() : users.push(values),
      } as unknown as Db;
      await expect(removeSession(db, { userId: "u", token: "t" })).rejects.toThrow(why);
      expect(users).toEqual([["u"]]);
    }
  });

  // Each way the run can end: a pass, a failed audit, the run itself throwing.
  for (const [ending, run, found] of [
    ["passes", async () => [], []],
    ["finds problems", async () => ["a score under 90"], ["a score under 90"]],
    [
      "throws",
      async () => {
        throw new Error("Lighthouse CI could not start");
      },
      ["the run failed: Lighthouse CI could not start"],
    ],
  ] as const) {
    it(`is removed when the run ${ending}, and nothing prints the token`, async () => {
      const { db, statements } = recordingDb();
      const opened: string[] = [];
      const open = async <T>(action: (db: Db) => Promise<T>) => {
        opened.push("open");
        return action(db);
      };
      const printed = [
        vi.spyOn(process.stdout, "write"),
        vi.spyOn(process.stderr, "write"),
        vi.spyOn(console, "log"),
        vi.spyOn(console, "error"),
      ];
      let given = "";
      const result = await withSession(open, async (token) => {
        given = token;
        return run();
      });
      expect(result).toEqual(found);
      expect(opened).toEqual(["open", "open"]);
      expect(statements.map(({ text }) => text.trim().split(/\s+/)[0])).toEqual([
        "WITH",
        "DELETE",
        "DELETE",
      ]);
      expect(statements[1]!.values).toEqual([given]);
      for (const spy of printed) {
        expect(JSON.stringify(spy.mock.calls)).not.toContain(given);
      }
    });
  }

  it("a failed clean-up is added after what the run found, never in its place", async () => {
    let calls = 0;
    const open = async <T>(action: (db: Db) => Promise<T>) => {
      calls += 1;
      if (calls === 2) throw new Error("the database went away");
      return action(recordingDb().db);
    };
    expect(await withSession(open, async () => ["the audited page was sign-in"])).toEqual([
      "the audited page was sign-in",
      "clean-up: the database went away",
    ]);
  });

  it("is not run, and nothing is removed, when the session cannot be made", async () => {
    const run = vi.fn(async () => []);
    const open = async () => {
      throw new Error("refused");
    };
    await expect(withSession(open, run)).rejects.toThrow("refused");
    expect(run).not.toHaveBeenCalled();
  });
});
