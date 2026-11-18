import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { MAGIC_LINK_DIR } from "../playwright.config";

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
