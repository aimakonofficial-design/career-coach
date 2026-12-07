import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import { MAGIC_LINK_DIR, RUN_ID } from "../playwright.config";
import { withTestDatabase } from "./database";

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

// The journeys create and delete users and enrolments straight in the database, so they
// open it only through the shared helper, which refuses any database that is not named as a
// development, test or CI one, before connecting and again once connected.
export { testDatabaseUrl } from "./database";

/**
 * Test setup, straight in the test database: enrols an e2e user in a track or makes them
 * an admin, as the owner's `pnpm course-access` command (and, from Phase 3, the path engine) does.
 */
export async function grant(email: string, access: { track?: string; admin?: boolean }) {
  if (!/^e2e-[^@]+@example\.test$/.test(email)) throw new Error("grant() is for e2e users only");
  await withTestDatabase(async (client) => {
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
  });
}

/**
 * Test setup, straight in the test database: stores a passed quiz for an e2e user, as
 * `submitQuiz` would (plan item T1: a pass is what opens the next course). Only until the
 * quiz page (item QZ2) lets a journey pass a quiz through the browser.
 */
export async function passQuiz(email: string, courseId: string) {
  if (!/^e2e-[^@]+@example\.test$/.test(email)) throw new Error("passQuiz() is for e2e users only");
  await withTestDatabase(async (client) => {
    const done = await client.query(
      `INSERT INTO quiz_attempts (id, user_id, course_id, answers, score, passed, taken_at, updated_at)
       SELECT 'e2e-' || md5(random()::text), id, $2, '[0,0,0,0,0,0,null,null,null,null]'::jsonb, 10, true, now(), now()
       FROM users WHERE email = $1`,
      [email, courseId],
    );
    expect(done.rowCount).toBe(1);
  });
}

/**
 * The lesson editor's text: the textarea's value, or, once CodeMirror has been swapped in
 * (plan item L2), its lines. Short code only: CodeMirror draws the lines in view and a margin.
 */
export function editorText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const area = document.querySelector<HTMLTextAreaElement>("textarea[data-editor]");
    if (area) return area.value;
    const lines = document.querySelectorAll("[data-editor=code] .cm-line");
    return Array.from(lines, (line) => line.textContent).join("\n");
  });
}

/**
 * Replaces the text in the lesson editor (the textarea or CodeMirror) as a learner does, with
 * select-all and a paste. Not `fill`: with a phone's user agent CodeMirror puts its own
 * selection back when it gets the focus, after the select-all that `fill` makes, and the text
 * was added at the caret instead (@codemirror/view 6.44).
 */
export async function replaceCode(box: Locator, code: string) {
  await box.press("ControlOrMeta+A");
  if (code) await box.page().keyboard.insertText(code);
  else await box.press("Delete");
}
