import { test, expect } from '@playwright/test';
import { adminPassword } from '../support/env';
import { createBackendUser, expectFlashError, expectFlashSuccess, mailLogOffset, mailLogSince, signInFresh } from '../support/backend';

const anonymous = { storageState: { cookies: [], origins: [] } };

test.describe('Backend authentication', () => {
  test.describe('anonymous', () => {
    test.use(anonymous);

    test('AUTH-01 sign in with valid credentials opens the dashboard', async ({ page }) => {
      await page.goto('/backend/backend/auth/signin');
      await page.locator('input[name=login]').fill('admin');
      await page.locator('input[name=password]').fill(adminPassword());
      await page.locator('button.login-button').click();
      await expect(page).toHaveURL(/\/backend$/);
      await expect(page).toHaveTitle(/Dashboard/);
    });

    test('AUTH-02 wrong password is rejected and stays on sign-in', async ({ page }) => {
      await page.goto('/backend/backend/auth/signin');
      await page.locator('input[name=login]').fill('admin');
      await page.locator('input[name=password]').fill('not-the-password');
      await page.locator('button.login-button').click();
      await expectFlashError(page);
      await expect(page).toHaveURL(/auth\/signin/);
    });

    test('AUTH-03 empty login is rejected by validation', async ({ page }) => {
      await page.goto('/backend/backend/auth/signin');
      await page.locator('input[name=password]').fill('whatever');
      await page.locator('button.login-button').click();
      await expectFlashError(page, /login/i);
      await expect(page).toHaveURL(/auth\/signin/);
    });

    test('AUTH-04 password shorter than 4 characters is rejected by validation', async ({ page }) => {
      await page.goto('/backend/backend/auth/signin');
      await page.locator('input[name=login]').fill('admin');
      await page.locator('input[name=password]').fill('abc');
      await page.locator('button.login-button').click();
      await expectFlashError(page, /password/i);
    });

    test('AUTH-05 unauthenticated protected request redirects to sign-in without protected data', async ({ page }) => {
      const res = await page.goto('/backend/backend/users');
      await expect(page).toHaveURL(/auth\/signin/);
      expect(res?.ok()).toBeTruthy();
      await expect(page.locator('body')).not.toContainText('Administrators');
      await expect(page.locator('.control-list')).toHaveCount(0);
    });

    test('AUTH-06 after sign-in the user returns to the originally requested page', async ({ page }) => {
      await page.goto('/backend/system/settings');
      await expect(page).toHaveURL(/auth\/signin/);
      await page.locator('input[name=login]').fill('admin');
      await page.locator('input[name=password]').fill(adminPassword());
      await page.locator('button.login-button').click();
      await expect(page).toHaveURL(/\/backend\/system\/settings/);
    });

    test('AUTH-07 password restore for a known login sends a reset link', async ({ page }) => {
      const offset = mailLogOffset();
      await page.goto('/backend/backend/auth/restore');
      await page.locator('input[name=login]').fill('admin');
      await page.locator('button[type=submit]').click();
      await expect(page).toHaveURL(/auth\/signin/);
      await expectFlashSuccess(page);
      await expect.poll(() => mailLogSince(offset)).toMatch(/auth\/reset\/\d+\/\w+/);
    });

    test('AUTH-08 password restore for an unknown login shows the same message and sends no mail', async ({ page }) => {
      const offset = mailLogOffset();
      await page.goto('/backend/backend/auth/restore');
      await page.locator('input[name=login]').fill('nobody-here');
      await page.locator('button[type=submit]').click();
      await expect(page).toHaveURL(/auth\/signin/);
      await expectFlashSuccess(page);
      expect(mailLogSince(offset)).not.toMatch(/auth\/reset\//);
    });

    test('AUTH-09 password restore with empty login is rejected by validation', async ({ page }) => {
      await page.goto('/backend/backend/auth/restore');
      await page.locator('button[type=submit]').click();
      await expectFlashError(page, /login/i);
    });

    test('AUTH-10 reset with an invalid code is rejected', async ({ page }) => {
      await page.goto('/backend/backend/auth/reset/1/not-a-real-code');
      await page.locator('input[name=password]').fill('Another-Pass-123');
      await page.locator('button[type=submit]').click();
      await expectFlashError(page);
    });
  });

  test('AUTH-11 authenticated session shows the signed-in user in the backend', async ({ page }) => {
    await page.goto('/backend/backend/myaccount');
    await expect(page.locator('input[name="User[login]"]')).toHaveValue('admin');
  });

  test('AUTH-12 reset with a valid code sets a new password that signs in, for that user', async ({ browser }) => {
    // Uses a dedicated user so the shared admin session is never invalidated.
    const { context: adminCtx, page } = await signInFresh(browser);
    const login = `reset${Date.now().toString(36)}`;
    await createBackendUser(page, login, 'Initial-Pass-1');
    await adminCtx.close();

    const anon = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const p = await anon.newPage();
    const offset = mailLogOffset();
    await p.goto('/backend/backend/auth/restore');
    await p.locator('input[name=login]').fill(login);
    await p.locator('button[type=submit]').click();
    await expectFlashSuccess(p);
    let link = '';
    await expect.poll(() => (link = mailLogSince(offset).match(/https?:\/\/[^\s"']+auth\/reset\/\d+\/\w+/)?.[0] ?? '')).not.toBe('');
    await p.goto(link);
    await p.locator('input[name=password]').fill('Changed-Pass-2');
    await p.locator('button[type=submit]').click();
    await expect(p).toHaveURL(/auth\/signin/);
    await expectFlashSuccess(p);
    await anon.close();

    const { context, page: signed } = await signInFresh(browser, login, 'Changed-Pass-2');
    // A user without dashboard access lands on My Account; either way they are signed in as themselves.
    await expect(signed).not.toHaveURL(/auth\/signin/);
    await signed.goto('/backend/backend/myaccount');
    await expect(signed.locator('input[name="User[login]"]')).toHaveValue(login);
    await context.close();
  });

  test('AUTH-13 sign out ends the session and protected pages redirect to sign-in', async ({ browser, page }) => {
    // Winter's logout clears the user's remember token, which ends EVERY session of that user.
    // Sign out a throwaway user so the shared admin session used by later specs stays valid.
    const login = `out${Date.now().toString(36)}`;
    await createBackendUser(page, login, 'Signout-Pass-1');
    const { context, page: userPage } = await signInFresh(browser, login, 'Signout-Pass-1');
    await expect(userPage).not.toHaveURL(/auth\/signin/);
    await userPage.goto('/backend/backend/auth/signout');
    await expect(userPage).toHaveURL(/auth\/signin/);
    await userPage.goto('/backend/backend/myaccount');
    await expect(userPage).toHaveURL(/auth\/signin/);
    await context.close();
  });
});
