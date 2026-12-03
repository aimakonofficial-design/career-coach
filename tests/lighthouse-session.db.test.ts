import { describe, expect, it } from "vitest";
import { type Db, withTestDatabase } from "../e2e/database";
import { SESSION_DATABASE, TRACK, withSession } from "../scripts/ci/lighthouse-session";

// What the recorded statements in lighthouse-session.test.ts cannot prove: the one statement
// makes a learner Auth.js accepts (a session that has not expired, an enrolment for Course 1's
// track) in this schema, and the removal leaves no row behind, even when the run fails.
describe("the Lighthouse session against a real database (plan item LH0)", () => {
  const open = <T>(action: (db: Db) => Promise<T>) => withTestDatabase(action, SESSION_DATABASE);
  const rowsOf = (token: string) =>
    open(async (db) => {
      const found = await db.query(
        `SELECT s.user_id, s.expires > (now() AT TIME ZONE 'utc') AS live,
                s.expires < (now() AT TIME ZONE 'utc') + interval '61 minutes' AS short,
                u.email, e.track_id
           FROM sessions s JOIN users u ON u.id = s.user_id
           LEFT JOIN enrollments e ON e.user_id = u.id
          WHERE s.session_token = $1`,
        [token],
      );
      return found.rows as {
        user_id: string;
        live: boolean;
        short: boolean;
        email: string;
        track_id: string;
      }[];
    });
  const leftOf = (userId: string) =>
    open(async (db) => {
      const counts = await db.query(
        `SELECT (SELECT count(*) FROM users WHERE id = $1)::int AS users,
                (SELECT count(*) FROM enrollments WHERE user_id = $1)::int AS enrollments,
                (SELECT count(*) FROM sessions WHERE user_id = $1)::int AS sessions`,
        [userId],
      );
      return counts.rows[0] as { users: number; enrollments: number; sessions: number };
    });

  it("makes a live, enrolled session for the run, and removes every row after it", async () => {
    let userId = "";
    const found = await withSession(open, async (token) => {
      const rows = await rowsOf(token);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ live: true, short: true, track_id: TRACK });
      expect(rows[0]!.email).toMatch(/^e2e-[a-z0-9]+-lesson@example\.test$/);
      userId = rows[0]!.user_id;
      return [];
    });
    expect(found).toEqual([]);
    expect(await leftOf(userId)).toEqual({ users: 0, enrollments: 0, sessions: 0 });
  });

  it("removes every row when the run fails", async () => {
    let userId = "";
    expect(
      await withSession(open, async (token) => {
        userId = (await rowsOf(token))[0]!.user_id;
        throw new Error("Lighthouse failed");
      }),
    ).toEqual(["the run failed: Lighthouse failed"]);
    expect(userId).not.toBe("");
    expect(await leftOf(userId)).toEqual({ users: 0, enrollments: 0, sessions: 0 });
  });
});

// The clean-up when the server has already deleted the session (Auth.js does, for an expired
// one): the learner still goes, and the step is told.
describe("the clean-up after the session row is gone", () => {
  it("removes the learner and reports it", async () => {
    const open = <T>(action: (db: Db) => Promise<T>) => withTestDatabase(action, SESSION_DATABASE);
    let userId = "";
    const found = await withSession(open, (token) =>
      open(async (db) => {
        userId = String(
          (await db.query("SELECT user_id FROM sessions WHERE session_token = $1", [token])).rows[0]
            ?.user_id,
        );
        await db.query("DELETE FROM sessions WHERE session_token = $1", [token]);
        return ["the audited page was sign-in"];
      }),
    );
    expect(found).toEqual([
      "the audited page was sign-in",
      "clean-up: the session row was gone before the clean-up",
    ]);
    const left = await open((db) => db.query("SELECT 1 FROM users WHERE id = $1", [userId]));
    expect(userId).toMatch(/^e2e-lighthouse-/);
    expect(left.rowCount).toBe(0);
  });
});
