import { test as setup, expect } from '@playwright/test';
import { adminPassword, adminStatePath } from './env';

setup('authenticate seeded admin', async ({ page }) => {
  await page.goto('/backend');
  await page.locator('input[name=login]').fill('admin');
  await page.locator('input[name=password]').fill(adminPassword());
  await page.locator('button.login-button').click();
  await expect(page).toHaveURL(/\/backend$/);
  await page.context().storageState({ path: adminStatePath });
});
