import { randomBytes } from "node:crypto";
import type { DatabaseRule, Db } from "../../e2e/database";

// The learner and session that Lighthouse signs in with on the lesson page (plan for Phase 2,
// item LH0): made in a test database only, and removed however the run ends.
export const TRACK = "frontier"; // opens Course 1, as the lesson journeys enrol their learners

/** A test or CI database only: unlike the journeys, never the development one. */
export const SESSION_DATABASE: DatabaseRule = {
  name: /^[A-Za-z0-9_]+_(test|ci)$/,
  refusal: "The Lighthouse session is made only in a database whose name ends in _test or _ci",
};

export type Session = { userId: string; token: string };
export type Open = <T>(action: (db: Db) => Promise<T>) => Promise<T>;

/**
 * A learner enrolled for Course 1 with a session written to expire in an hour, in one
 * statement. Auth.js moves `expires` to its maxAge (30 days) when the session is first used.
 */
export async function createSession(db: Db): Promise<Session> {
  const tag = randomBytes(6).toString("hex");
  const session = { userId: `e2e-lighthouse-${tag}`, token: randomBytes(32).toString("hex") };
  await db.query(
    `WITH learner AS (
       INSERT INTO users (id, email, updated_at) VALUES ($1, $2, now()) RETURNING id
     ), enrolled AS (
       INSERT INTO enrollments (id, user_id, track_id, updated_at)
       SELECT id, id, $3, now() FROM learner
     )
     INSERT INTO sessions (id, session_token, user_id, expires, updated_at)
     SELECT id, $4, id, (now() AT TIME ZONE 'utc') + interval '1 hour', now() FROM learner`,
    // `e2e-` addresses: a journey's clean-up removes one a crash left behind, a day later.
    [session.userId, `e2e-lighthouse${tag}-lesson@example.test`, TRACK, session.token],
  );
  return session;
}

/** Removes the session row and the learner (their enrolment goes with them), in any case. */
export async function removeSession(db: Db, { userId, token }: Session): Promise<void> {
  const removed = db.query("DELETE FROM sessions WHERE session_token = $1", [token]);
  await Promise.allSettled([removed]);
  await db.query("DELETE FROM users WHERE id = $1", [userId]);
  // Auth.js deletes a session it finds expired; then the audited page was sign-in.
  if ((await removed).rowCount !== 1)
    throw new Error("the session row was gone before the clean-up");
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Runs `run` with a new session, then removes it; a failed clean-up is added, never put first. */
export async function withSession(
  open: Open,
  run: (token: string) => Promise<string[]>,
): Promise<string[]> {
  const session = await open(createSession);
  const problems: string[] = [];
  try {
    problems.push(...(await run(session.token)));
  } catch (error) {
    problems.push(`the run failed: ${message(error)}`);
  }
  try {
    await open((db) => removeSession(db, session));
  } catch (error) {
    problems.push(`clean-up: ${message(error)}`);
  }
  return problems;
}
