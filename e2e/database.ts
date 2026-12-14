import { Client } from "pg";

/**
 * The one way test code outside `pnpm test:db` opens the database (plan for Phase 2,
 * section 11.2; item LH0): the address must name a test database, and once connected the
 * database is asked its own name (`current_database()`), so that nothing the address could
 * hide sends the rows somewhere else.
 */
export type DatabaseRule = { name: RegExp; refusal: string };
export type Db = Pick<Client, "query">;

/** The journeys: a development, test or CI database. */
export const E2E_DATABASE: DatabaseRule = {
  name: /_(dev|test|ci)$/,
  refusal: "e2e runs only against a database whose name ends in _dev, _test or _ci",
};

/**
 * The address, when it names a database the rule allows; an error that never shows it. The
 * address is always passed in, so the answer never depends on the shell a test runs in.
 */
export function testDatabaseUrl(url: string | undefined, rule = E2E_DATABASE): string {
  let name = "";
  try {
    const parsed = new URL(url ?? "");
    // A `host=` parameter, or an address that is not a plain postgres one (a socket, for
    // instance), can send the connection somewhere else than the address says.
    const plain = /^postgres(ql)?:$/.test(parsed.protocol) && !parsed.searchParams.has("host");
    if (plain) name = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  } catch {
    // Reported below, without the address: it can hold a password.
  }
  if (!rule.name.test(name)) throw new Error(rule.refusal);
  return url as string;
}

/** Asks the connected database its name, and refuses one the rule does not allow. */
export async function checkTestDatabase(db: Db, rule = E2E_DATABASE): Promise<void> {
  const connected = await db.query("SELECT current_database() AS name");
  const name = String((connected.rows[0] as { name?: unknown } | undefined)?.name ?? "");
  if (!rule.name.test(name)) throw new Error(rule.refusal);
}

/** Connects, checks, runs the action and always disconnects. */
export async function withTestDatabase<T>(
  action: (db: Client) => Promise<T>,
  rule = E2E_DATABASE,
  connect = (connectionString: string) => new Client({ connectionString }),
): Promise<T> {
  const client = connect(testDatabaseUrl(process.env.DATABASE_URL, rule));
  await client.connect();
  try {
    await checkTestDatabase(client, rule);
    return await action(client);
  } finally {
    await client.end();
  }
}

type StoredChecklist = Record<string, { done?: boolean; href?: string }>;

/**
 * Test setup, straight in the test database: an e2e user's stored checklist of a course, in
 * the shape J1a's repository stores (`{ [deliverable id]: { done, href } }`), for a user the
 * journey created and granted, as `grant()` does (plan item J1b-1a).
 */
export async function storeChecklist(email: string, courseId: string, items: StoredChecklist) {
  if (!/^e2e-[^@]+@example\.test$/.test(email))
    throw new Error("storeChecklist() is for e2e users only");
  await withTestDatabase(async (client) => {
    const done = await client.query(
      `INSERT INTO projects (id, user_id, course_id, items, updated_at)
       SELECT 'e2e-' || md5(random()::text), id, $2, $3::jsonb, now() FROM users WHERE email = $1
       ON CONFLICT (user_id, course_id) DO UPDATE SET items = EXCLUDED.items, updated_at = now()`,
      [email, courseId, JSON.stringify(items)],
    );
    if (done.rowCount !== 1) throw new Error("storeChecklist(): no such user");
  });
}

/** Test setup: an e2e user's plan, as a paid subscription would set it (plan item J1b-1b). */
export async function setPlan(email: string, plan: "free" | "learner" | "coached") {
  if (!/^e2e-[^@]+@example\.test$/.test(email)) throw new Error("setPlan() is for e2e users only");
  await withTestDatabase(async (client) => {
    const done = await client.query(
      `INSERT INTO subscriptions (id, user_id, plan, updated_at)
       SELECT 'e2e-' || md5(random()::text), id, $2::"Plan", now() FROM users WHERE email = $1
       ON CONFLICT (user_id) DO UPDATE SET plan = EXCLUDED.plan, updated_at = now()`,
      [email, plan],
    );
    if (done.rowCount !== 1) throw new Error("setPlan(): no such user");
  });
}

/** Test setup: takes every track away from an e2e user, so no course is open to them. */
export async function withdraw(email: string) {
  if (!/^e2e-[^@]+@example\.test$/.test(email)) throw new Error("withdraw() is for e2e users only");
  await withTestDatabase(async (client) => {
    await client.query(
      "DELETE FROM enrollments WHERE user_id = (SELECT id FROM users WHERE email = $1)",
      [email],
    );
  });
}
