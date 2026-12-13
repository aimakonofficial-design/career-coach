import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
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
 * The text of every visible link, button and summary whose background is the --primary token:
 * the page's filled controls (plan section 8; the ruling on #160, 8.1: on the path, at most
 * one, and exactly one whenever the resume target is not the path itself).
 */
export function filledControls(page: Page) {
  return page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.backgroundColor = "var(--primary)";
    document.body.append(probe);
    const primary = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return [...document.querySelectorAll("a, button, summary")]
      .filter((element) => {
        const box = element.getBoundingClientRect();
        return box.width > 0 && getComputedStyle(element).backgroundColor === primary;
      })
      .map((element) => element.textContent?.trim());
  });
}

/**
 * Opens `url` with the page's script chunks held back, so that the server's HTML is shown and
 * not yet hydrated (issue #180, plan item ED1): `act` runs then, with Run still disabled, as a
 * learner on a slow device acts. The chunks are let through after it, and this resolves once
 * the page has hydrated (Run enabled), with the route taken off.
 */
export async function beforeHydration(page: Page, url: string, act: () => Promise<void>) {
  const held: (() => Promise<void>)[] = [];
  let open = false;
  const chunks = /\/_next\/static\/chunks\/.+\.js(\?.*)?$/;
  await page.route(chunks, (route) => {
    if (open) return route.continue();
    held.push(() => route.continue());
  });
  await page.goto(url, { waitUntil: "commit" });
  const run = page.getByRole("button", { name: "Run", exact: true });
  await expect(page.getByRole("textbox", { name: "Your code" })).toBeVisible();
  await expect(run).toBeDisabled();
  await expect.poll(() => held.length).toBeGreaterThan(0);
  await act();
  // Still the server's HTML: nothing of the page's own script ran while the learner acted.
  await expect(run).toBeDisabled();
  open = true;
  await Promise.all(held.splice(0).map((go) => go()));
  await expect(run).toBeEnabled();
  await page.unroute(chunks);
}

/** The editor's selection: start, end, and whether it has the focus. */
const selectionOf = (page: Page) =>
  page.getByRole("textbox", { name: "Your code" }).evaluate((box: HTMLTextAreaElement) => ({
    start: box.selectionStart,
    end: box.selectionEnd,
    focused: document.activeElement === box,
  }));

/**
 * Issue #180 (plan item ED1), on a lesson page with an editor, signed in, with no draft yet: a
 * caret placed before hydration, and then a selection over the saved text with this device's
 * draft (and its own caret) in place, are where the learner put them once the page has
 * hydrated, with the focus, and what is typed then lands there.
 */
export async function expectEarlyCaretKept(page: Page, url: string) {
  const editor = page.getByRole("textbox", { name: "Your code" });
  // A caret three characters before the end, by the keys (Home and End do nothing with a
  // phone's user agent; Ctrl+End or Cmd+End does).
  let text = "";
  let at = 0;
  await beforeHydration(page, url, async () => {
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
    text = await editor.inputValue();
    at = text.length - 3;
    expect(await selectionOf(page)).toEqual({ start: at, end: at, focused: true });
  });
  expect(await selectionOf(page)).toEqual({ start: at, end: at, focused: true });
  const saved = page.waitForResponse(
    (response) => response.url().endsWith("/code") && response.request().method() === "POST",
  );
  await page.keyboard.type("#");
  text = `${text.slice(0, at)}#${text.slice(at)}`;
  await expect(editor).toHaveValue(text);
  expect((await saved).status()).toBe(200);

  // Everything selected before hydration, over the saved text, while the device's draft of it
  // holds a caret of its own (after the "#"): the selection stands, not the draft's caret.
  await beforeHydration(page, url, async () => {
    await expect(editor).toHaveValue(text);
    await editor.click();
    await page.keyboard.press("ControlOrMeta+A");
    expect(await selectionOf(page)).toEqual({ start: 0, end: text.length, focused: true });
  });
  expect(await selectionOf(page)).toEqual({ start: 0, end: text.length, focused: true });
  await page.keyboard.type("print(1)");
  await expect(editor).toHaveValue("print(1)");
}

/**
 * The user tag a lesson page sends with every write, for an e2e user: what
 * src/server/user-tag.ts makes of the account's id (issue #166).
 */
export async function userTagOf(email: string) {
  const id = await withTestDatabase(async (client) => {
    const { rows } = await client.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [
      email,
    ]);
    return rows[0]?.id ?? "";
  });
  return createHash("sha256").update(id).digest("base64url").slice(0, 16);
}
