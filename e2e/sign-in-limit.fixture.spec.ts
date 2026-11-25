import { access, rm } from "node:fs/promises";
import path from "node:path";
import type { Page } from "@playwright/test";
import { CLIENT_HEADER, MAGIC_LINK_DIR } from "../playwright.config";
import { clientOf, expect, test } from "./fixture-test";
import { readMagicLink, testEmail } from "./helpers";

// Plan item SI1 (plan for Phase 2, section 6.1), on the fixture server with the default
// counts: 3 emails per address in 15 minutes, 10 per client address in an hour. The
// server's clock is fixed (TEST_NOW, 09:00 UTC), so every request falls in one window and
// the hour's window ends at 10:00 UTC. Each test is its own client (fixture-test.ts).

const linkFile = (email: string) => path.join(MAGIC_LINK_DIR, `${encodeURIComponent(email)}.txt`);
const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );

/** Asks for a sign-in email through the sign-in page, as a visitor does. */
async function ask(page: Page, email: string, locale = "en") {
  await page.goto(`/${locale}/sign-in`);
  await page.locator("#email").fill(email);
  await page.locator('form:has(#email) button[type="submit"]').click();
}

test("the fourth email to one address in 15 minutes is not sent, and the visitor still sees the check-email page", async ({
  page,
}, testInfo) => {
  const email = testEmail(`limit-address-${testInfo.project.name}`);
  for (let i = 1; i <= 3; i++) {
    await ask(page, email);
    await expect(page).toHaveURL(/\/en\/check-email$/);
    await readMagicLink(email);
    await rm(linkFile(email));
  }

  await ask(page, email);
  // Exactly what a sent email shows: nothing tells the visitor, or anyone else asking for
  // this address, that it was limited.
  await expect(page).toHaveURL(/\/en\/check-email$/);
  await expect(page.getByRole("heading", { level: 1, name: "Check your email" })).toBeVisible();
  // (Next's own route announcer is an alert outside main.)
  await expect(page.locator('main [role="alert"]')).toHaveCount(0);
  // The page is shown only once the request has been handled, so a sent link would be there.
  expect(await exists(linkFile(email)), "no fourth email").toBe(false);

  // Another address from the same client is sent: the limit is the address's.
  const other = testEmail(`limit-address-other-${testInfo.project.name}`);
  await ask(page, other);
  await expect(page).toHaveURL(/\/en\/check-email$/);
  await readMagicLink(other);
});

test.describe("per client address", () => {
  // The device's time zone: 10:00 UTC is 15:00 in Tashkent.
  test.use({ timezoneId: "Asia/Tashkent" });

  test("the eleventh from one client address in an hour is refused with the sentence; another client address is accepted", async ({
    page,
  }, testInfo) => {
    const name = `limit-ip-${testInfo.project.name}`;
    for (let i = 1; i <= 10; i++) {
      await ask(page, testEmail(`${name}-${i}`));
      await expect(page).toHaveURL(/\/en\/check-email$/);
    }

    const eleventh = testEmail(`${name}-11`);
    await ask(page, eleventh);
    await expect(page).toHaveURL(/\/en\/sign-in\?/);
    await expect(page.locator('p[role="alert"]')).toHaveText(
      "Too many sign-in requests from your network. Try again after 15:00.",
    );
    expect(await exists(linkFile(eleventh)), "no eleventh email").toBe(false);
    // The form is still there to use later, and the page fits a phone.
    await expect(page.locator("#email")).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    // In the visitor's language.
    await ask(page, testEmail(`${name}-12`), "ru");
    await expect(page.locator('p[role="alert"]')).toHaveText(
      "Слишком много запросов на вход из вашей сети. Попробуйте снова после 15:00.",
    );
    await ask(page, testEmail(`${name}-13`), "uz");
    await expect(page.locator('p[role="alert"]')).toHaveText(
      "Tarmog‘ingizdan kirish so‘rovlari juda ko‘p. 15:00 dan keyin qayta urinib ko‘ring.",
    );

    // Straight to Auth.js's own endpoint, past the page: limited all the same.
    const direct = testEmail(`${name}-direct`);
    const { csrfToken } = (await (await page.request.get("/api/auth/csrf")).json()) as {
      csrfToken: string;
    };
    const posted = await page.request.post("/api/auth/signin/resend", {
      form: { csrfToken, email: direct, callbackUrl: "/en" },
      maxRedirects: 0,
    });
    expect(posted.status()).toBe(302);
    expect(posted.headers().location).toMatch(/\/sign-in\?error=/);
    expect(await exists(linkFile(direct)), "no email through the endpoint").toBe(false);

    // Another client address has its own allowance.
    await page.context().setExtraHTTPHeaders({ [CLIENT_HEADER]: clientOf(`${testInfo.testId}-b`) });
    const accepted = testEmail(`${name}-other`);
    await ask(page, accepted);
    await expect(page).toHaveURL(/\/en\/check-email$/);
    await readMagicLink(accepted);
  });
});
