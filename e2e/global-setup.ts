import { rm } from "node:fs/promises";
import { Client } from "pg";
import { MAGIC_LINK_DIR } from "../playwright.config";
import { testDatabaseUrl } from "./helpers";

/** Remove users left by earlier runs so the journeys start from a new account. */
export default async function globalSetup() {
  await rm(MAGIC_LINK_DIR, { recursive: true, force: true });
  const client = new Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    await client.query("DELETE FROM users WHERE email LIKE 'e2e-%@example.test'");
    await client.query(
      "DELETE FROM verification_tokens WHERE identifier LIKE 'e2e-%@example.test'",
    );
  } finally {
    await client.end();
  }
}
