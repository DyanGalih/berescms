import { expect, type Browser, type Page } from '@playwright/test';
import { button, confirmDialog, expectFlashSuccess, signInFresh } from './backend';

export const anonymous = { storageState: { cookies: [], origins: [] } };

export const rows = (page: Page) => page.locator('.control-list tbody tr[data-record-id], .control-list tbody tr.rowlink');

/** Rows whose given column has exactly this text. */
export const rowBy = (page: Page, column: string, value: string) =>
  rows(page).filter({ has: page.locator(`td.list-cell-name-${column}`).getByText(value, { exact: true }) });

/** Type into the list toolbar search and wait for the list to refresh. List state is kept per session. */
export async function search(page: Page, term: string) {
  const box = page.getByPlaceholder('Search...');
  const refreshed = () =>
    page.waitForResponse((r) => (r.request().headers()['x-winter-request-handler'] ?? '').endsWith('onSubmit'));
  if (await box.inputValue()) {
    const cleared = refreshed();
    await box.fill('');
    await box.press('Enter');
    await cleared;
  }
  if (!term) return;
  const done = page.waitForResponse(
    (r) =>
      (r.request().headers()['x-winter-request-handler'] ?? '').endsWith('onSubmit') &&
      decodeURIComponent((r.request().postData() ?? '').replace(/\+/g, ' ')).includes(`=${term}`),
  );
  await box.pressSequentially(term);
  await done;
}

/**
 * Forms submit with `data-browser-validate`, so native HTML validation (required, type=email) would stop an invalid
 * value in the browser. Relaxing those attributes lets a case exercise the model's server-side rule.
 */
export async function bypassBrowserValidation(page: Page) {
  await page.locator('form input[required], form input[type=email]').evaluateAll((els) =>
    els.forEach((e) => {
      e.removeAttribute('required');
      if (e.getAttribute('type') === 'email') e.setAttribute('type', 'text');
    }),
  );
}

export const tab = (page: Page, title: string) => page.locator(`.nav-tabs a[title="${title}"]`);

export interface NewUser {
  login?: string;
  email?: string;
  password?: string;
  confirmation?: string;
}

/** Fill the Users create form with a manual password (does not submit). */
export async function fillUserForm(page: Page, user: NewUser) {
  await page.goto('/backend/backend/users/create');
  await page.getByText('Auto-generate password', { exact: true }).click();
  await expect(page.locator('input[name="User[password]"]')).toBeEnabled();
  await page.locator('input[name="User[login]"]').fill(user.login ?? '');
  await page.locator('input[name="User[email]"]').fill(user.email ?? '');
  await page.locator('input[name="User[password]"]').fill(user.password ?? '');
  await page.locator('input[name="User[password_confirmation]"]').fill(user.confirmation ?? user.password ?? '');
}

export async function deleteCurrentRecord(page: Page, flashText: RegExp) {
  await page.locator('[data-request="onDelete"]').click();
  await confirmDialog(page);
  await expectFlashSuccess(page, flashText);
}

export async function saveForm(page: Page, flashText: RegExp) {
  await button(page, 'Save').click();
  await expectFlashSuccess(page, flashText);
}

/** Sign in through the real form and prove the session belongs to that login. */
export async function expectCanSignIn(browser: Browser, login: string, password: string) {
  const { context, page } = await signInFresh(browser, login, password);
  await expect(page).not.toHaveURL(/auth\/signin/);
  await page.goto('/backend/backend/myaccount');
  await expect(page.locator('input[name="User[login]"]')).toHaveValue(login);
  await context.close();
}

export async function expectCannotSignIn(browser: Browser, login: string, password: string) {
  const { context, page } = await signInFresh(browser, login, password);
  await expect(page.locator('.flash-message.error').last()).toBeVisible();
  await expect(page).toHaveURL(/auth\/signin/);
  await context.close();
}

/** Decode the quoted-printable body the log mail driver writes. */
export const decodeMail = (raw: string) =>
  raw.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
