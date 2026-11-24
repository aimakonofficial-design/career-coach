import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { Client } from "pg";
import { MAGIC_LINK_DIR, RUN_ID } from "../playwright.config";

/** The name a test database must have; checked on the address and again once connected. */
export const TEST_DATABASE_NAME = /_(dev|test|ci)$/;

/**
 * A new address for a test user of this run. Every spec builds its addresses here, so
 * that the run's clean-up finds them and no other run's clean-up does.
 */
export const testEmail = (name: string) => `e2e-${RUN_ID}-${name}-${Date.now()}@example.test`;
// (An account made by hand that should outlive a day must not start with `e2e-`: any run
// removes `e2e-` users that are more than a day old.)

/** Reads the sign-in link the server wrote for this address (APP_ENV=test only). */
export async function readMagicLink(email: string): Promise<string> {
  const file = path.join(MAGIC_LINK_DIR, `${encodeURIComponent(email)}.txt`);
  let link = "";
  await expect
    .poll(
      async () => {
        link = await readFile(file, "utf8").catch(() => "");
        return link;
      },
      { timeout: 15_000 },
    )
    .toContain("/api/auth/callback/");
  return link;
}

export async function signIn(page: Page, email: string, locale = "en") {
  await page.goto(`/${locale}/sign-in`);
  await page.locator("#email").fill(email);
  await page.locator('form:has(#email) button[type="submit"]').click();
  await expect(page).toHaveURL(/\/check-email/);
  await page.goto(await readMagicLink(email));
}

/**
 * The journeys create and delete users and enrolments straight in the database, so they
 * refuse any database that is not named as a development, test or CI one.
 */
export function testDatabaseUrl(): string {
  const url = process.env.DATABASE_URL ?? "";
  let name = "";
  try {
    const parsed = new URL(url);
    // A `host=` parameter, or an address that is not a plain postgres one (a socket, for
    // instance), can send the connection somewhere else than the address says.
    const plain = /^postgres(ql)?:$/.test(parsed.protocol) && !parsed.searchParams.has("host");
    if (plain) name = parsed.pathname.replace(/^\//, "");
  } catch {
    // Reported below.
  }
  if (!TEST_DATABASE_NAME.test(name)) {
    throw new Error("e2e runs only against a database whose name ends in _dev, _test or _ci");
  }
  return url;
}

/**
 * Test setup, straight in the test database: enrols an e2e user in a track or makes them
 * an admin, as the owner's `pnpm course-access` command (and, from Phase 3, the path engine) does.
 */
export async function grant(email: string, access: { track?: string; admin?: boolean }) {
  if (!/^e2e-[^@]+@example\.test$/.test(email)) throw new Error("grant() is for e2e users only");
  const client = new Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    if (access.admin) {
      const done = await client.query("UPDATE users SET role = 'admin' WHERE email = $1", [email]);
      expect(done.rowCount).toBe(1);
    }
    if (access.track) {
      const done = await client.query(
        `INSERT INTO enrollments (id, user_id, track_id, updated_at)
         SELECT 'e2e-' || md5(random()::text), id, $2, now() FROM users WHERE email = $1`,
        [email, access.track],
      );
      expect(done.rowCount).toBe(1);
    }
  } finally {
    await client.end();
  }
}

/**
 * Test setup, straight in the test database: stores a passed quiz for an e2e user, as
 * `submitQuiz` would (plan item T1: a pass is what opens the next course). Only until the
 * quiz page (item QZ2) lets a journey pass a quiz through the browser.
 */
export async function passQuiz(email: string, courseId: string) {
  if (!/^e2e-[^@]+@example\.test$/.test(email)) throw new Error("passQuiz() is for e2e users only");
  const client = new Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    const done = await client.query(
      `INSERT INTO quiz_attempts (id, user_id, course_id, answers, score, passed, taken_at, updated_at)
       SELECT 'e2e-' || md5(random()::text), id, $2, '[0,0,0,0,0,0,null,null,null,null]'::jsonb, 10, true, now(), now()
       FROM users WHERE email = $1`,
      [email, courseId],
    );
    expect(done.rowCount).toBe(1);
  } finally {
    await client.end();
  }
}
