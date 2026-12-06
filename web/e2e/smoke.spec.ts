import { expect, test } from '@playwright/test';

// Parcours minimal : l'application démarre, sans erreur dans la console, et affiche son premier écran.
test('l’application démarre sans erreur', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.locator('h1').first()).toBeVisible();
  expect(errors).toEqual([]);
});
