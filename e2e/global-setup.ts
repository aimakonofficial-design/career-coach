import { rm } from "node:fs/promises";
import { Client } from "pg";
import { MAGIC_LINK_DIR, RUN_ID } from "../playwright.config";
import { TEST_DATABASE_NAME, testDatabaseUrl } from "./helpers";

type Db = Pick<Client, "query">;

/** `%`, `_` and `\\` in a run id would otherwise act as wildcards in LIKE. */
const literal = (text: string) => text.replace(/[\\%_]/g, (character) => `\\${character}`);

/**
 * Removes the test users of one run, and test users that any run left behind more than a
 * day ago, and the sign-in limit's rows made more than a day ago. It never touches the users of another run that may be going on beside this
 * one, in another working copy or started by hand against the same database.
 */
export async function removeTestUsers(db: Db, runId: string): Promise<void> {
  // The address was checked before connecting; this asks the database itself, so that the
  // delete below is refused wherever it is called from and whatever the address said.
  const connected = await db.query("SELECT current_database() AS name");
  const name = String((connected.rows[0] as { name?: unknown } | undefined)?.name ?? "");
  if (!TEST_DATABASE_NAME.test(name)) {
    throw new Error("test users are removed only from a database named _dev, _test or _ci");
  }
  const own = `e2e-${literal(runId)}-%@example.test`;
  for (const [table, column] of [
    ["users", "email"],
    ["verification_tokens", "identifier"],
  ] as const) {
    // `created_at` holds UTC without a zone, so "a day ago" is taken in UTC as well;
    // compared with the session's own time it would be off by the server's offset.
    await db.query(
      `DELETE FROM ${table}
        WHERE ${column} LIKE $1
           OR (${column} LIKE 'e2e-%@example.test'
               AND created_at < (now() AT TIME ZONE 'utc') - interval '1 day')`,
      [own],
    );
  }
  // The sign-in limit's counts (plan for Phase 2, section 6.1): no row names a run, so
  // every row made more than a day ago goes, by any run. The server deletes them as well,
  // but by its own clock, which the fixture server fixes (TEST_NOW).
  await db.query(
    `DELETE FROM sign_in_attempts
      WHERE created_at < (now() AT TIME ZONE 'utc') - interval '1 day'`,
  );
}

async function withDatabase(action: (client: Client) => Promise<void>) {
  const client = new Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    await action(client);
  } finally {
    await client.end();
  }
}

export const cleanUp = () => withDatabase((client) => removeTestUsers(client, RUN_ID));

export default async function globalSetup() {
  await rm(MAGIC_LINK_DIR, { recursive: true, force: true });
  await cleanUp();
}
