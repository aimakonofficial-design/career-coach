import { rm } from "node:fs/promises";
import { Client } from "pg";
import { MAGIC_LINK_DIR, RUN_ID } from "../playwright.config";
import { testDatabaseUrl } from "./helpers";

type Db = Pick<Client, "query">;

/** `%`, `_` and `\\` in a run id would otherwise act as wildcards in LIKE. */
const literal = (text: string) => text.replace(/[\\%_]/g, (character) => `\\${character}`);

/**
 * Removes the test users of one run, and test users that any run left behind more than a
 * day ago. It never touches the users of another run that may be going on beside this
 * one, in another working copy or started by hand against the same database.
 */
export async function removeTestUsers(db: Db, runId: string): Promise<void> {
  const own = `e2e-${literal(runId)}-%@example.test`;
  for (const [table, column] of [
    ["users", "email"],
    ["verification_tokens", "identifier"],
  ] as const) {
    await db.query(
      `DELETE FROM ${table}
        WHERE ${column} LIKE $1
           OR (${column} LIKE 'e2e-%@example.test' AND created_at < now() - interval '1 day')`,
      [own],
    );
  }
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
