import { expect, type Page, type Browser } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { adminPassword, srcRoot } from './env';

/** Winter flash message shown after AJAX handlers and postbacks. */
export const flash = (page: Page) => page.locator('.flash-message').last();

export async function expectFlashSuccess(page: Page, text?: string | RegExp) {
  const msg = page.locator('.flash-message.success').last();
  await expect(msg).toBeVisible();
  if (text) await expect(msg).toContainText(text);
}

export async function expectFlashError(page: Page, text?: string | RegExp) {
  const msg = page.locator('.flash-message.error').last();
  await expect(msg).toBeVisible();
  if (text) await expect(msg).toContainText(text);
}

/** Accept a Winter `data-request-confirm` dialog. */
export async function confirmDialog(page: Page) {
  const ok = page.locator('.sweet-alert.visible button.confirm, .sweet-alert.showSweetAlert button.confirm');
  await ok.click();
}

/** Sign in through the real form in a fresh, cookie-less context. */
export async function signInFresh(browser: Browser, login = 'admin', password = adminPassword()) {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto('/backend/backend/auth/signin');
  await page.locator('input[name=login]').fill(login);
  await page.locator('input[name=password]').fill(password);
  await page.locator('button.login-button').click();
  return { context, page };
}

/** Byte offset of the shared mail log, so a case reads only mail it caused. */
const mailLog = path.join(srcRoot, 'storage/logs/system.log');
export const mailLogOffset = () => (fs.existsSync(mailLog) ? fs.statSync(mailLog).size : 0);
export function mailLogSince(offset: number): string {
  if (!fs.existsSync(mailLog)) return '';
  const fd = fs.openSync(mailLog, 'r');
  const size = fs.statSync(mailLog).size;
  const buf = Buffer.alloc(Math.max(0, size - offset));
  fs.readSync(fd, buf, 0, buf.length, offset);
  fs.closeSync(fd);
  return buf.toString('utf8');
}

/** Create a backend user through the real Users form with a manually set password. */
export async function createBackendUser(page: Page, login: string, password: string, extra: { firstName?: string } = {}) {
  await page.goto('/backend/backend/users/create');
  await page.locator('input[name="User[login]"]').fill(login);
  await page.locator('input[name="User[email]"]').fill(`${login}@example.test`);
  if (extra.firstName) await page.locator('input[name="User[first_name]"]').fill(extra.firstName);
  await page.getByText('Auto-generate password', { exact: true }).click();
  await expect(page.locator('input[name="User[password]"]')).toBeEnabled();
  await page.locator('input[name="User[password]"]').fill(password);
  await page.locator('input[name="User[password_confirmation]"]').fill(password);
  await button(page, 'Create').click();
  await expect(page).toHaveURL(/users\/update\/\d+/);
  return Number(page.url().match(/update\/(\d+)/)![1]);
}

/** Toolbar/form button by its exact visible label (Create, Save, Save and close, Delete...). */
// Winter icon fonts add a glyph to the accessible name, so match the visible text content instead.
export const button = (page: Page, name: string) =>
  page.locator('button:visible, a.btn:visible').filter({ hasText: new RegExp(`^\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`) }).first();
