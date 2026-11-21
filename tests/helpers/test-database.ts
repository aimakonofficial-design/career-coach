/**
 * The database tests (`pnpm test:db`, files named *.db.test.ts) create and delete rows,
 * so they run only against a database whose name ends in `_test` or `_ci`: a scratch
 * database or CI's. Anything else, including the development database, is refused with
 * an error, never skipped: a test that did not run must not look like one that passed.
 */
export const DATABASE_RULE =
  "pnpm test:db runs only against a database whose name ends in _test or _ci; " +
  "set DATABASE_URL to a scratch database (docs/runbook.md, Database tests)";

/**
 * The address, when it names a scratch database; an error otherwise. The address is
 * always passed in: nothing here reads the environment by itself, so the answer never
 * depends on the shell a test happens to run in.
 */
export function scratchDatabaseUrl(url: string | undefined): string {
  let name = "";
  try {
    const parsed = new URL(url ?? "");
    // A `host=` parameter would send the connection somewhere else than the address says.
    if (/^postgres(ql)?:$/.test(parsed.protocol) && !parsed.searchParams.has("host")) {
      name = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
    }
  } catch {
    // Reported below, without the address: it can hold a password.
  }
  if (!/^[A-Za-z0-9_]+_(test|ci)$/.test(name)) throw new Error(DATABASE_RULE);
  return url as string;
}

/**
 * Vitest global set-up of vitest.db.config.mts: refuse before any test file is loaded.
 * A throw here is printed by Vitest under "No test files found" and a stack; printing
 * the rule and exiting leaves it as the last and only explanation.
 */
export default function setup() {
  try {
    scratchDatabaseUrl(process.env.DATABASE_URL);
  } catch (error) {
    console.error(`\n${(error as Error).message}\n`);
    process.exit(1);
  }
}
