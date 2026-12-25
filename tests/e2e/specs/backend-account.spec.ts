import { createHash } from 'node:crypto';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { button, expectFlashError, expectFlashSuccess, signInFresh } from '../support/backend';
import { uid } from '../support/env';
import { freshUser, PASSWORD, png } from '../support/account-logs';

const field = (page: Page, name: string) => page.locator(`input[name="User[${name}]"]`);
const myAccount = '/backend/backend/myaccount';

async function save(page: Page) {
  await button(page, 'Save').click();
}

async function expectSignIn(browser: Browser, login: string, password: string, succeeds: boolean) {
  const { context, page } = await signInFresh(browser, login, password);
  if (succeeds) {
    await expect(page).not.toHaveURL(/auth\/signin/);
  } else {
    await expectFlashError(page);
    await expect(page).toHaveURL(/auth\/signin/);
  }
  await context.close();
}

/** Upload through the avatar dropzone and wait until the server has stored the file. */
async function uploadAvatar(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('[data-field-name=avatar] .upload-button').click();
  await (await chooser).setFiles(file);
}

const avatarItem = (page: Page) => page.locator('[data-field-name=avatar] .upload-object.is-success');

test.describe('My Account', () => {
  let user: Awaited<ReturnType<typeof freshUser>>;

  test.beforeEach(async ({ browser, page }) => {
    user = await freshUser(browser, page);
    await user.page.goto(myAccount);
  });

  test.afterEach(async () => {
    await user.context.close();
  });

  test('ACC-01 saving first name, last name and email persists after reload', async () => {
    const p = user.page;
    const email = `${uid('mail')}@example.test`;
    await field(p, 'first_name').fill('Grace');
    await field(p, 'last_name').fill('Hopper');
    await field(p, 'email').fill(email);
    await save(p);
    await expectFlashSuccess(p);
    await p.reload();
    await expect(field(p, 'first_name')).toHaveValue('Grace');
    await expect(field(p, 'last_name')).toHaveValue('Hopper');
    await expect(field(p, 'email')).toHaveValue(email);
  });

  test('ACC-02 changing the login keeps the session and the new login signs in', async ({ browser }) => {
    const p = user.page;
    const login = uid('renamed');
    await field(p, 'login').fill(login);
    await save(p);
    await expectFlashSuccess(p);
    await p.reload();
    await expect(p).toHaveURL(/myaccount/);
    await expect(field(p, 'login')).toHaveValue(login);
    await expectSignIn(browser, login, PASSWORD, true);
    await expectSignIn(browser, user.login, PASSWORD, false);
  });

  test('ACC-03 changing the password keeps the session; only the new password signs in', async ({ browser }) => {
    const p = user.page;
    await field(p, 'password').fill('Changed-Pass-2');
    await field(p, 'password_confirmation').fill('Changed-Pass-2');
    await save(p);
    await expectFlashSuccess(p);
    await p.reload();
    await expect(field(p, 'login')).toHaveValue(user.login);
    await expectSignIn(browser, user.login, 'Changed-Pass-2', true);
    await expectSignIn(browser, user.login, PASSWORD, false);
  });

  test('ACC-04 mismatched password confirmation is rejected', async ({ browser }) => {
    const p = user.page;
    await field(p, 'password').fill('Changed-Pass-2');
    await field(p, 'password_confirmation').fill('Changed-Pass-3');
    await save(p);
    await expectFlashError(p, /password confirmation does not match/i);
    await expectSignIn(browser, user.login, PASSWORD, true);
    await expectSignIn(browser, user.login, 'Changed-Pass-2', false);
  });

  test('ACC-05 a 3 character password is rejected', async ({ browser }) => {
    const p = user.page;
    await field(p, 'password').fill('abc');
    await field(p, 'password_confirmation').fill('abc');
    await save(p);
    await expectFlashError(p, /password.*at least 4/i);
    await expectSignIn(browser, user.login, PASSWORD, true);
  });

  test('ACC-06 a 4 character password is accepted', async ({ browser }) => {
    const p = user.page;
    await field(p, 'password').fill('abcd');
    await field(p, 'password_confirmation').fill('abcd');
    await save(p);
    await expectFlashSuccess(p);
    await expectSignIn(browser, user.login, 'abcd', true);
  });

  test('ACC-07 an email already used by another account is rejected', async () => {
    const p = user.page;
    await field(p, 'email').fill('admin@example.com');
    await save(p);
    await expectFlashError(p, /email has already been taken/i);
    await p.reload();
    await expect(field(p, 'email')).toHaveValue(`${user.login}@example.test`);
  });

  test('ACC-08 a login already used by another account is rejected', async () => {
    const p = user.page;
    await field(p, 'login').fill('admin');
    await save(p);
    await expectFlashError(p, /login has already been taken/i);
    await p.reload();
    await expect(field(p, 'login')).toHaveValue(user.login);
  });

  test('ACC-09 email shorter than 6 characters is rejected and 6 characters is accepted', async () => {
    const p = user.page;
    await field(p, 'email').fill('a@b.c');
    await save(p);
    await expectFlashError(p, /email.*between 6 and 255/i);
    await p.reload();
    await expect(field(p, 'email')).toHaveValue(`${user.login}@example.test`);

    await field(p, 'email').fill('a@bc.d');
    await save(p);
    await expectFlashSuccess(p);
    await p.reload();
    await expect(field(p, 'email')).toHaveValue('a@bc.d');
  });

  test('ACC-10 a 1 character login is rejected and a 2 character login is accepted', async () => {
    const p = user.page;
    await field(p, 'login').fill('q');
    await save(p);
    await expectFlashError(p, /login.*between 2 and 255/i);
    await p.reload();
    await expect(field(p, 'login')).toHaveValue(user.login);

    await field(p, 'login').fill('qz');
    await save(p);
    await expectFlashSuccess(p);
    await p.reload();
    await expect(field(p, 'login')).toHaveValue('qz');
  });

  test('ACC-11 an empty email is not submitted', async () => {
    const p = user.page;
    await field(p, 'email').fill('');
    await save(p);
    expect(await field(p, 'email').evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(true);
    await p.reload();
    await expect(field(p, 'email')).toHaveValue(`${user.login}@example.test`);
  });

  test('ACC-12 an uploaded avatar is kept after save and shown in the account menu', async () => {
    const p = user.page;
    await uploadAvatar(p, { name: 'avatar.png', mimeType: 'image/png', buffer: png(300, 300) });
    await expect(avatarItem(p)).toHaveCount(1);
    await save(p);
    await expectFlashSuccess(p);
    await p.reload();
    await expect(avatarItem(p)).toHaveCount(1);
    await expect(p.locator('img.account-avatar')).toHaveAttribute('src', /storage\/app\/uploads\/public\/.+\.png/);
  });

  test('ACC-13 removing the avatar persists', async () => {
    const p = user.page;
    await uploadAvatar(p, { name: 'avatar.png', mimeType: 'image/png', buffer: png(300, 300) });
    await expect(avatarItem(p)).toHaveCount(1);
    await save(p);
    await expectFlashSuccess(p);
    await p.reload();
    await avatarItem(p).hover();
    await p.locator('[data-field-name=avatar] .upload-remove-button').click();
    await p.locator('.sweet-alert.visible button.confirm').click();
    await expect(avatarItem(p)).toHaveCount(0);
    await save(p);
    await p.reload();
    await expect(p.locator('[data-field-name=avatar] .upload-button')).toBeVisible();
    await expect(avatarItem(p)).toHaveCount(0);
    await expect(p.locator('img.account-avatar')).toHaveAttribute('src', /gravatar\.com/);
  });

  test('ACC-14 a non-image file is refused as avatar', async () => {
    const p = user.page;
    await uploadAvatar(p, { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image') });
    await expect(p.locator('[data-field-name=avatar] .upload-object.is-error')).toHaveCount(1);
    await expect(avatarItem(p)).toHaveCount(0);
    await save(p);
    await p.reload();
    await expect(avatarItem(p)).toHaveCount(0);
    await expect(p.locator('img.account-avatar')).toHaveAttribute('src', /gravatar\.com/);
  });
});

test.describe('Files', () => {
  const original = png(300, 200);
  let user: Awaited<ReturnType<typeof freshUser>>;
  let publicUrl = '';
  let code = '';

  test.beforeEach(async ({ browser, page }) => {
    user = await freshUser(browser, page);
    const p = user.page;
    await p.goto(myAccount);
    await uploadAvatar(p, { name: 'photo.png', mimeType: 'image/png', buffer: original });
    await expect(avatarItem(p)).toHaveCount(1);
    await save(p);
    await expectFlashSuccess(p);
    await p.reload();
    const id = await avatarItem(p).getAttribute('data-id');
    publicUrl = (await avatarItem(p).getAttribute('data-path'))!;
    const diskName = publicUrl.split('/').pop()!;
    // Same code Backend\Controllers\Files::getUniqueCode() builds for this attachment.
    code = Buffer.from(`${id}!${createHash('md5').update(`photo.png!${diskName}`).digest('hex')}`).toString('base64');
  });

  test.afterEach(async () => {
    await user.context.close();
  });

  test('FIL-01 the public URL of the uploaded file returns the uploaded bytes', async () => {
    const res = await user.page.request.get(publicUrl);
    expect(res.status()).toBe(200);
    expect(Buffer.compare(await res.body(), original)).toBe(0);
  });

  test('FIL-02 the backend file URL returns the uploaded bytes under the original name', async () => {
    const res = await user.page.request.get(`/backend/backend/files/get/${code}`);
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('image/png');
    expect(res.headers()['content-disposition']).toContain('photo.png');
    expect(Buffer.compare(await res.body(), original)).toBe(0);
  });

  test('FIL-03 the backend thumbnail URL returns an image of the requested size', async () => {
    const res = await user.page.request.get(`/backend/backend/files/thumb/${code}/60/40/exact/png`);
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('image/png');
    const body = await res.body();
    // PNG IHDR: width at byte 16, height at byte 20.
    expect([body.readUInt32BE(16), body.readUInt32BE(20)]).toEqual([60, 40]);
  });

  test('FIL-04 a file URL for a file that does not exist returns the 404 page', async () => {
    const missing = Buffer.from(`999999!${'0'.repeat(32)}`).toString('base64');
    for (const url of [`/backend/backend/files/get/${missing}`, `/backend/backend/files/thumb/${missing}/60/40/exact/png`]) {
      const res = await user.page.request.get(url);
      expect(res.status()).toBe(404);
    }
  });
});

test.describe('Backend preferences', () => {
  let user: Awaited<ReturnType<typeof freshUser>>;
  const url = '/backend/backend/preferences';
  const select = (p: Page, name: string) => p.locator(`select[name="Preference[${name}]"]`);
  const hidden = (p: Page, name: string) => p.locator(`input[name="Preference[${name}]"]`);
  const checkbox = (p: Page, name: string) => p.locator(`input[type=checkbox][name="Preference[${name}]"]`);
  const codeTab = (p: Page) => p.locator('.nav-tabs a[title="Code editor"]').click();

  async function savePreferences(p: Page) {
    await p.locator('button[data-request=onSave]').click();
    await expectFlashSuccess(p);
  }

  test.beforeEach(async ({ browser, page }) => {
    user = await freshUser(browser, page, { superuser: true });
    await user.page.goto(url);
  });

  test.afterEach(async () => {
    await user.context.close();
  });

  test('PRF-01 saving a locale translates the backend and persists', async () => {
    const p = user.page;
    await select(p, 'locale').selectOption('fr');
    await savePreferences(p);
    await p.reload();
    await expect(select(p, 'locale')).toHaveValue('fr');
    await expect(p.locator('button[data-request=onSave]')).toContainText('Enregistrer');
  });

  test('PRF-02 saving a timezone persists and is applied to backend pages', async () => {
    const p = user.page;
    await select(p, 'timezone').selectOption('Asia/Jakarta');
    await savePreferences(p);
    await p.reload();
    await expect(select(p, 'timezone')).toHaveValue('Asia/Jakarta');
    await expect(p.locator('meta[name=backend-timezone]')).toHaveAttribute('content', 'Asia/Jakarta');
  });

  test('PRF-03 saving code editor settings persists after reload', async () => {
    const p = user.page;
    await codeTab(p);
    await select(p, 'editor_font_size').selectOption('15');
    await select(p, 'editor_tab_size').selectOption('2');
    await p.locator('[data-field-name=editor_word_wrap] li[data-value="80"]').click();
    await expect(checkbox(p, 'editor_show_gutter')).toBeChecked();
    await p.locator('[data-field-name=editor_show_gutter] label').last().click();
    await expect(checkbox(p, 'editor_use_hard_tabs')).not.toBeChecked();
    await p.locator('[data-field-name=editor_use_hard_tabs] label').last().click();
    await savePreferences(p);
    await p.reload();
    await expect(select(p, 'editor_font_size')).toHaveValue('15');
    await expect(select(p, 'editor_tab_size')).toHaveValue('2');
    await expect(hidden(p, 'editor_word_wrap')).toHaveValue('80');
    await expect(checkbox(p, 'editor_show_gutter')).not.toBeChecked();
    await expect(checkbox(p, 'editor_use_hard_tabs')).toBeChecked();
  });

  test('PRF-04 reset to default restores the default preferences', async () => {
    const p = user.page;
    const defaultTimezone = await select(p, 'timezone').inputValue();
    await select(p, 'locale').selectOption('fr');
    await select(p, 'timezone').selectOption('Asia/Jakarta');
    await codeTab(p);
    await select(p, 'editor_font_size').selectOption('16');
    await savePreferences(p);
    await p.reload();
    await expect(select(p, 'editor_font_size')).toHaveValue('16');

    await p.locator('button[data-request=onResetDefault]').click();
    await p.locator('.sweet-alert.visible button.confirm').click();
    await expect(select(p, 'locale')).toHaveValue('en');
    await p.reload();
    await expect(select(p, 'locale')).toHaveValue('en');
    await expect(select(p, 'timezone')).toHaveValue(defaultTimezone);
    await expect(select(p, 'editor_font_size')).toHaveValue('12');
    await expect(p.locator('button[data-request=onSave]')).toContainText('Save');
  });

  test('PRF-05 preferences belong to the user who saved them', async ({ page }) => {
    const p = user.page;
    await select(p, 'timezone').selectOption('Asia/Tokyo');
    await savePreferences(p);
    await page.goto(url);
    await expect(select(page, 'timezone')).not.toHaveValue('Asia/Tokyo');
  });
});
