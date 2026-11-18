import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("a signed-out visitor is sent to sign-in", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/en\/sign-in$/);
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
});

test("sign in by magic link, see the home page, switch language, sign out", async ({
  page,
}, testInfo) => {
  const email = `e2e-${testInfo.project.name}-${Date.now()}@example.test`;

  await signIn(page, email);

  // Signed-in home page with the free plan created for the new user.
  await expect(page).toHaveURL(/\/en$/);
  await expect(page.getByTestId("signed-in-as")).toContainText(email);
  await expect(page.getByTestId("plan")).toHaveText("Plan: Free");

  // The session survives a reload.
  await page.reload();
  await expect(page.getByTestId("signed-in-as")).toContainText(email);

  // Same page in Russian and Uzbek.
  await page.getByRole("link", { name: "Русский" }).click();
  await expect(page).toHaveURL(/\/ru$/);
  await expect(page.getByTestId("plan")).toHaveText("Тариф: Бесплатный");
  await page.getByRole("link", { name: "O‘zbekcha" }).click();
  await expect(page).toHaveURL(/\/uz$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "uz");

  // A signed-in user never sees the sign-in form.
  await page.goto("/uz/sign-in");
  await expect(page).toHaveURL(/\/uz$/);

  await page.getByRole("button", { name: "Chiqish" }).click();
  await expect(page).toHaveURL(/\/uz\/sign-in$/);
  await page.goto("/en");
  await expect(page).toHaveURL(/\/en\/sign-in$/);
});

test("a magic link works only once", async ({ page, browser }, testInfo) => {
  const email = `e2e-once-${testInfo.project.name}-${Date.now()}@example.test`;
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toContainText(email);
  const { readMagicLink } = await import("./helpers");
  const usedLink = await readMagicLink(email);

  const other = await browser.newContext();
  const stranger = await other.newPage();
  await stranger.goto(usedLink);
  await expect(stranger).toHaveURL(/\/sign-in\?error=/);
  await expect(stranger.locator('p[role="alert"]')).toContainText("could not sign you in");
  await other.close();
});
