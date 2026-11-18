import { expect, test } from "@playwright/test";

// The parts of the SPEC section 13 friction audit that apply to Phase 0 pages.
// "Current lesson one click away" joins in Phase 2, when lessons exist.
for (const locale of ["en", "ru", "uz"]) {
  test(`sign-in (${locale}): no modal on load, fits the viewport`, async ({ page }) => {
    let dialogs = 0;
    page.on("dialog", (dialog) => {
      dialogs += 1;
      void dialog.dismiss();
    });

    await page.goto(`/${locale}/sign-in`);
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    expect(dialogs).toBe(0);
    await expect(page.locator('[role="dialog"], dialog[open]')).toHaveCount(0);

    // No horizontal scrolling (phone portrait in the mobile project).
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    // Touch targets on the form are at least 44px tall.
    for (const target of [page.locator("#email"), page.locator("form:has(#email) button")]) {
      const box = await target.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  });
}
