import { test, expect, type Page } from '@playwright/test';
import { uid } from '../support/env';
import {
  button, confirmDialog, createBackendUser, expectFlashError, expectFlashSuccess,
  mailLogOffset, mailLogSince, signInFresh,
} from '../support/backend';
import {
  anonymous, bypassBrowserValidation, decodeMail, deleteCurrentRecord, expectCanSignIn, expectCannotSignIn,
  fillUserForm, rowBy, rows, saveForm, search, tab,
} from '../support/users';

const PASSWORD = 'Valid-Pass-123';

/** Create and expect the server to refuse; then prove nothing was stored under `probe`. */
async function expectCreateRejected(page: Page, message: RegExp, probe: string) {
  await bypassBrowserValidation(page);
  await button(page, 'Create').click();
  await expectFlashError(page, message);
  await expect(page).toHaveURL(/users\/create/);
  if (probe) {
    await page.goto('/backend/backend/users');
    await search(page, probe);
    await expect(page.locator('.control-list')).toContainText('There are no records in this view.');
  }
}

async function expectCreated(page: Page) {
  await button(page, 'Create').click();
  await expectFlashSuccess(page, /Administrator created/i);
  await expect(page).toHaveURL(/users\/update\/\d+/);
}

const field = (page: Page, name: string) => page.locator(`input[name="User[${name}]"]`);

test.describe('Backend users: list', () => {
  test('USR-01 search finds a user by login, email and full name', async ({ page }) => {
    const login = uid('srch');
    const first = uid('Fn');
    await createBackendUser(page, login, PASSWORD, { firstName: first });
    await page.goto('/backend/backend/users');
    for (const term of [login, `${login}@example.test`, first]) {
      await search(page, term);
      await expect(rows(page)).toHaveCount(1);
      await expect(rowBy(page, 'login', login)).toBeVisible();
    }
  });

  test('USR-02 search with no match shows the empty message', async ({ page }) => {
    await page.goto('/backend/backend/users');
    await search(page, uid('nomatch'));
    await expect(page.locator('.control-list')).toContainText('There are no records in this view.');
    await expect(rows(page)).toHaveCount(0);
  });

  test('USR-03 sorting by the Login column orders rows both ways', async ({ page }) => {
    const prefix = uid('sort');
    await createBackendUser(page, `${prefix}bbb`, PASSWORD);
    await createBackendUser(page, `${prefix}aaa`, PASSWORD);
    await page.goto('/backend/backend/users');
    await search(page, prefix);
    await expect(rows(page)).toHaveCount(2);
    const header = page.locator('th.list-cell-name-login');
    const cells = page.locator('.control-list tbody td.list-cell-name-login');
    const ascending = [`${prefix}aaa`, `${prefix}bbb`];
    for (let i = 0; i < 2; i++) {
      const wasAsc = /sort-asc/.test((await header.getAttribute('class'))!) && /active/.test((await header.getAttribute('class'))!);
      await header.locator('a').click();
      const expected = wasAsc ? [...ascending].reverse() : ascending;
      await expect(header).toHaveClass(wasAsc ? /sort-desc/ : /sort-asc/);
      await expect(cells).toHaveText(expected);
    }
  });

  test('USR-04 Super User filter switches between non-superusers and superusers', async ({ browser, page }) => {
    const login = uid('flt');
    await createBackendUser(page, login, PASSWORD);
    const fresh = await signInFresh(browser);
    const p = fresh.page;
    await expect(p).toHaveURL(/\/backend$/);
    await p.goto('/backend/backend/users');
    const toggle = p.locator('[data-scope-name="is_superuser"] label');
    await toggle.click(); // indeterminate -> "no"
    await expect(rowBy(p, 'login', 'admin')).toHaveCount(0);
    await expect(rowBy(p, 'login', login)).toBeVisible();
    await toggle.click(); // "no" -> "yes"
    await expect(rowBy(p, 'login', 'admin')).toBeVisible();
    await expect(rowBy(p, 'login', login)).toHaveCount(0);
    await fresh.context.close();
  });

  test('USR-05 Role filter lists only users holding the chosen role', async ({ browser, page }) => {
    const withRole = uid('role');
    const without = uid('norole');
    await fillUserForm(page, { login: withRole, email: `${withRole}@example.test`, password: PASSWORD });
    await page.getByText('Publisher', { exact: true }).click();
    await expectCreated(page);
    await createBackendUser(page, without, PASSWORD);

    const fresh = await signInFresh(browser);
    const p = fresh.page;
    await expect(p).toHaveURL(/\/backend$/);
    await p.goto('/backend/backend/users');
    await expect(rowBy(p, 'login', without)).toBeVisible();
    await p.locator('[data-scope-name="role_id"].filter-scope').click();
    await p.locator('.control-popover .filter-items a', { hasText: 'Publisher' }).click();
    await p.locator('.control-popover [data-filter-action="apply"]').click();
    await expect(rowBy(p, 'login', without)).toHaveCount(0);
    await expect(rowBy(p, 'login', 'admin')).toHaveCount(0);
    await expect(rowBy(p, 'login', withRole)).toBeVisible();
    await fresh.context.close();
  });

  test('USR-06 Last login date range filter includes and excludes by sign-in date', async ({ browser, page }) => {
    const never = uid('never');
    await createBackendUser(page, never, PASSWORD);
    const fresh = await signInFresh(browser);
    const p = fresh.page;
    await expect(p).toHaveURL(/\/backend$/);
    await p.goto('/backend/backend/users');
    await expect(rowBy(p, 'login', never)).toBeVisible();

    // The picker parses the locale short date (M/D/YYYY for en).
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString('en-US');
    async function applyRange(after: string, before: string) {
      await p.locator('a.filter-scope-date[data-scope-name="login_date"]').click();
      const inputs = p.locator('.control-popover input[name="date"]');
      await inputs.nth(0).fill(after);
      await inputs.nth(0).press('Tab');
      await inputs.nth(1).fill(before);
      await inputs.nth(1).press('Tab');
      await p.locator('.control-popover [data-filter-action="filter"]').click();
    }

    // A full run creates many users, so narrow by search instead of relying on page 1.
    await applyRange(day(-2), day(2));
    await search(p, never);
    await expect(p.locator('.control-list')).toContainText('There are no records in this view.');
    await search(p, 'admin');
    await expect(rowBy(p, 'login', 'admin')).toBeVisible();
    await applyRange(day(-30), day(-20));
    await expect(rowBy(p, 'login', 'admin')).toHaveCount(0);
    await expect(p.locator('.control-list')).toContainText('There are no records in this view.');
    await fresh.context.close();
  });
});

test.describe('Backend users: create', () => {
  test('USR-07 create a user with a manual password and all profile fields', async ({ browser, page }) => {
    const login = uid('new');
    await fillUserForm(page, { login, email: `${login}@example.test`, password: PASSWORD });
    await field(page, 'first_name').fill('Ada');
    await field(page, 'last_name').fill('Lovelace');
    await expectCreated(page);
    await page.reload();
    await expect(field(page, 'login')).toHaveValue(login);
    await expect(field(page, 'email')).toHaveValue(`${login}@example.test`);
    await expect(field(page, 'first_name')).toHaveValue('Ada');
    await expect(field(page, 'last_name')).toHaveValue('Lovelace');
    await page.goto('/backend/backend/users');
    await search(page, login);
    await expect(rowBy(page, 'login', login)).toBeVisible();
    await expectCanSignIn(browser, login, PASSWORD);
  });

  test('USR-08 auto-generated password with invite is mailed and signs in', async ({ browser, page }) => {
    const login = uid('auto');
    const offset = mailLogOffset();
    await page.goto('/backend/backend/users/create');
    await expect(field(page, 'password')).toBeDisabled();
    await field(page, 'login').fill(login);
    await field(page, 'email').fill(`${login}@example.test`);
    await expectCreated(page);
    await expect.poll(() => mailLogSince(offset)).toContain(`${login}@example.test`);
    const mail = decodeMail(mailLogSince(offset));
    expect(mail).toContain('A user account has been created for you');
    expect(mail).toContain(login);
    const password = mail.match(/Password: `?([A-Za-z0-9]{22})\b/)?.[1];
    expect(password, 'generated 22-character password in the invite').toBeTruthy();
    await expectCanSignIn(browser, login, password!);
  });

  test('USR-09 create without invitation sends no mail', async ({ page }) => {
    const login = uid('quiet');
    await fillUserForm(page, { login, email: `${login}@example.test`, password: PASSWORD });
    await page.getByText('Send invitation by email', { exact: true }).click();
    await expect(field(page, 'send_invite').and(page.locator('[type=checkbox]'))).not.toBeChecked();
    const offset = mailLogOffset();
    await expectCreated(page);
    expect(mailLogSince(offset)).not.toContain(`${login}@example.test`);
  });

  test('USR-10 missing login is rejected', async ({ page }) => {
    const email = `${uid('nologin')}@example.test`;
    await fillUserForm(page, { email, password: PASSWORD });
    await expectCreateRejected(page, /login field is required/i, email);
  });

  test('USR-11 login of 1 character is rejected, 2 characters accepted', async ({ page }) => {
    const email = `${uid('short')}@example.test`;
    await fillUserForm(page, { login: 'q', email, password: PASSWORD });
    await expectCreateRejected(page, /login.*between 2 and 255/i, email);
    const two = `z${Math.floor(Math.random() * 10)}`;
    await fillUserForm(page, { login: two, email, password: PASSWORD });
    await expectCreated(page);
    await expect(field(page, 'login')).toHaveValue(two);
  });

  test('USR-12 login of 256 characters is rejected, 255 accepted', async ({ page }) => {
    const email = `${uid('long')}@example.test`;
    const base = uid('L');
    await fillUserForm(page, { login: base.padEnd(256, 'x'), email, password: PASSWORD });
    await expectCreateRejected(page, /login.*between 2 and 255/i, email);
    const max = base.padEnd(255, 'x');
    await fillUserForm(page, { login: max, email, password: PASSWORD });
    await expectCreated(page);
    await expect(field(page, 'login')).toHaveValue(max);
  });

  test('USR-13 duplicate login is rejected', async ({ page }) => {
    const login = uid('dupl');
    await createBackendUser(page, login, PASSWORD);
    const email = `${uid('other')}@example.test`;
    await fillUserForm(page, { login, email, password: PASSWORD });
    await expectCreateRejected(page, /login has already been taken/i, email);
  });

  test('USR-14 missing email is rejected', async ({ page }) => {
    const login = uid('nomail');
    await fillUserForm(page, { login, password: PASSWORD });
    await expectCreateRejected(page, /email field is required/i, login);
  });

  test('USR-15 email shorter than 6 characters is rejected, 6 accepted', async ({ page }) => {
    const login = uid('em5');
    await fillUserForm(page, { login, email: 'a@b.c', password: PASSWORD });
    await expectCreateRejected(page, /email.*between 6 and 255/i, login);
    const six = `${'abcdefghij'[Math.floor(Math.random() * 10)]}@bb.cc`;
    await fillUserForm(page, { login, email: six, password: PASSWORD });
    await expectCreated(page);
    await expect(field(page, 'email')).toHaveValue(six);
  });

  test('USR-16 email of 256 characters is rejected, 254 accepted', async ({ page }) => {
    // 254 is the longest address the framework's `email` rule accepts, so it is the reachable positive boundary.
    const login = uid('em256');
    const local = login.padEnd(64, 'x');
    const domain = (last: number) => [60, 60, 60, last].map((n) => 'd'.repeat(n)).join('.'); // 183 + last chars
    const over = `${local}@${domain(8)}`;
    const max = `${local}@${domain(6)}`;
    expect([over.length, max.length]).toEqual([256, 254]);
    await fillUserForm(page, { login, email: over, password: PASSWORD });
    await expectCreateRejected(page, /email.*between 6 and 255/i, login);
    await fillUserForm(page, { login, email: max, password: PASSWORD });
    await expectCreated(page);
    await expect(field(page, 'email')).toHaveValue(max);
  });

  test('USR-17 malformed email is rejected', async ({ page }) => {
    const login = uid('badmail');
    await fillUserForm(page, { login, email: 'not-an-email-address', password: PASSWORD });
    await expectCreateRejected(page, /email.*valid email/i, login);
  });

  test('USR-18 duplicate email is rejected', async ({ page }) => {
    const login = uid('mailown');
    await createBackendUser(page, login, PASSWORD);
    const other = uid('mailcopy');
    await fillUserForm(page, { login: other, email: `${login}@example.test`, password: PASSWORD });
    await expectCreateRejected(page, /email has already been taken/i, other);
  });

  test('USR-19 missing password is rejected when not auto-generated', async ({ page }) => {
    const login = uid('nopw');
    await fillUserForm(page, { login, email: `${login}@example.test` });
    await expectCreateRejected(page, /password field is required/i, login);
  });

  test('USR-20 password of 3 characters is rejected, 4 accepted', async ({ browser, page }) => {
    const login = uid('pw');
    await fillUserForm(page, { login, email: `${login}@example.test`, password: 'ab1' });
    await expectCreateRejected(page, /password.*at least 4/i, login);
    await fillUserForm(page, { login, email: `${login}@example.test`, password: 'ab12' });
    await expectCreated(page);
    await expectCanSignIn(browser, login, 'ab12');
  });

  test('USR-21 password confirmation mismatch is rejected', async ({ page }) => {
    const login = uid('mism');
    await fillUserForm(page, { login, email: `${login}@example.test`, password: PASSWORD, confirmation: `${PASSWORD}x` });
    await expectCreateRejected(page, /password.*(confirmation does not match|does not match)/i, login);
  });
});

test.describe('Backend users: update', () => {
  test('USR-22 updated profile fields persist after reload', async ({ page }) => {
    const login = uid('upd');
    const id = await createBackendUser(page, login, PASSWORD);
    const renamed = `${login}r`;
    await field(page, 'login').fill(renamed);
    await field(page, 'email').fill(`${renamed}@example.test`);
    await field(page, 'first_name').fill('Grace');
    await field(page, 'last_name').fill('Hopper');
    await saveForm(page, /Administrator updated/i);
    await page.goto(`/backend/backend/users/update/${id}`);
    await expect(field(page, 'login')).toHaveValue(renamed);
    await expect(field(page, 'email')).toHaveValue(`${renamed}@example.test`);
    await expect(field(page, 'first_name')).toHaveValue('Grace');
    await expect(field(page, 'last_name')).toHaveValue('Hopper');
  });

  test('USR-23 changing the password replaces the old one', async ({ browser, page }) => {
    const login = uid('chpw');
    await createBackendUser(page, login, PASSWORD);
    await field(page, 'password').fill('Second-Pass-456');
    await field(page, 'password_confirmation').fill('Second-Pass-456');
    await saveForm(page, /Administrator updated/i);
    await expectCannotSignIn(browser, login, PASSWORD);
    await expectCanSignIn(browser, login, 'Second-Pass-456');
  });

  test('USR-24 invalid update is rejected and the stored values are unchanged', async ({ page }) => {
    const taken = uid('taken');
    await createBackendUser(page, taken, PASSWORD);
    const login = uid('keep');
    const id = await createBackendUser(page, login, PASSWORD);
    await page.reload();
    await field(page, 'email').fill(`${taken}@example.test`);
    await button(page, 'Save').click();
    await expectFlashError(page, /email has already been taken/i);
    await page.reload();
    await expect(field(page, 'email')).toHaveValue(`${login}@example.test`);
    await field(page, 'password').fill('Second-Pass-456');
    await field(page, 'password_confirmation').fill('Different-789');
    await button(page, 'Save').click();
    await expectFlashError(page, /password.*match/i);
    expect(page.url()).toContain(`/update/${id}`);
  });

  test('USR-25 role, group and superuser assignment are saved and listed', async ({ page }) => {
    const login = uid('assign');
    const id = await createBackendUser(page, login, PASSWORD);
    await page.getByText('Developer', { exact: true }).click();
    await tab(page, 'Groups').click();
    await page.getByText('Owners', { exact: true }).click();
    await page.locator('[data-field-name="is_superuser"] .custom-switch').click();
    await saveForm(page, /Administrator updated/i);
    await page.goto(`/backend/backend/users/update/${id}`);
    await expect(page.getByLabel('Developer', { exact: true })).toBeChecked();
    await expect(page.locator('input[type=checkbox][name="User[is_superuser]"]')).toBeChecked();
    await tab(page, 'Groups').click();
    await expect(page.getByLabel('Owners', { exact: true })).toBeChecked();
    await page.goto('/backend/backend/users');
    await search(page, login);
    const row = rowBy(page, 'login', login);
    await expect(row.locator('td.list-cell-name-role')).toHaveText('Developer');
    await expect(row.locator('td.list-cell-name-groups')).toHaveText('Owners');
  });

  test('USR-26 a user permission override is saved and shown again', async ({ page }) => {
    const id = await createBackendUser(page, uid('perm'), PASSWORD);
    await tab(page, 'Permissions').click();
    const permission = page.locator('input[name^="User[permissions]["]').first();
    const name = (await permission.getAttribute('name'))!;
    const radio = (value: string) => page.locator(`input[name="${name}"][value="${value}"]`);
    await expect(radio('0')).toBeChecked();
    await page.locator(`label[for="${await radio('-1').getAttribute('id')}"]`).click();
    await saveForm(page, /Administrator updated/i);
    await page.goto(`/backend/backend/users/update/${id}`);
    await expect(radio('-1')).toBeChecked();
  });

  test('USR-27 opening your own user record goes to My Account', async ({ page }) => {
    await page.goto('/backend/backend/users/update/1');
    await expect(page).toHaveURL(/\/backend\/backend\/myaccount/);
    await expect(field(page, 'login')).toHaveValue('admin');
  });
});

test.describe('Backend users: delete and restore', () => {
  test('USR-28 deleted user leaves the list, shows with Show deleted, and cannot sign in', async ({ browser, page }) => {
    const login = uid('del');
    await createBackendUser(page, login, PASSWORD);
    await deleteCurrentRecord(page, /Administrator deleted/i);
    await expect(page).toHaveURL(/backend\/users$/);
    await expectCannotSignIn(browser, login, PASSWORD);

    const fresh = await signInFresh(browser);
    const p = fresh.page;
    await expect(p).toHaveURL(/\/backend$/);
    await p.goto('/backend/backend/users');
    await search(p, login);
    await expect(rows(p)).toHaveCount(0);
    await p.locator('[data-scope-name="show_deleted"] label').click();
    await expect(rowBy(p, 'login', login)).toBeVisible();
    await expect(rowBy(p, 'login', login)).toHaveClass(/strike/);
    await fresh.context.close();
  });

  test('USR-29 restoring a deleted user brings it back and allows sign-in', async ({ browser, page }) => {
    const login = uid('rest');
    const id = await createBackendUser(page, login, PASSWORD);
    await deleteCurrentRecord(page, /Administrator deleted/i);
    await page.goto(`/backend/backend/users/update/${id}`);
    await expect(page.getByText('This account has been deleted', { exact: true })).toBeVisible();
    await page.locator('[data-request="onRestore"]').click();
    await confirmDialog(page);
    await expectFlashSuccess(page, /Administrator restored/i);
    await expect(page.getByText('This account has been deleted', { exact: true })).toHaveCount(0);
    await page.goto('/backend/backend/users');
    await search(page, login);
    await expect(rowBy(page, 'login', login)).toBeVisible();
    await expectCanSignIn(browser, login, PASSWORD);
  });
});

test.describe('Backend users: account actions', () => {
  test('USR-30 suspended user is refused until an administrator unsuspends', async ({ browser, page }) => {
    const login = uid('susp');
    const id = await createBackendUser(page, login, PASSWORD);
    await expect(page.locator('[data-request="onUnsuspendUser"]')).toHaveCount(0);

    // Setup: exhaust the 5-attempt limit for this throwaway user only.
    const anon = await browser.newContext(anonymous);
    const p = await anon.newPage();
    for (let attempt = 0; attempt < 5; attempt++) {
      await p.goto('/backend/backend/auth/signin');
      await p.locator('input[name=login]').fill(login);
      await p.locator('input[name=password]').fill('wrong-password');
      await p.locator('button.login-button').click();
      await expectFlashError(p);
    }
    await anon.close();
    await expectCannotSignIn(browser, login, PASSWORD);

    await page.goto(`/backend/backend/users/update/${id}`);
    await page.locator('[data-request="onUnsuspendUser"]').click();
    await confirmDialog(page);
    await expectFlashSuccess(page, 'User has been unsuspended.');
    await expect(page.locator('[data-request="onUnsuspendUser"]')).toHaveCount(0);
    await expectCanSignIn(browser, login, PASSWORD);
  });

  test('USR-31 sign-in attempts are listed on the Failed Logins tab', async ({ browser, page }) => {
    const login = uid('thr');
    const id = await createBackendUser(page, login, PASSWORD);
    await expectCannotSignIn(browser, login, 'wrong-password');
    await page.goto(`/backend/backend/users/update/${id}`);
    const throttleTab = page.locator('.nav-tabs a').filter({ hasText: 'Failed Logins' });
    await throttleTab.click();
    const list = page.locator('[data-field-name="throttle"] .control-list');
    // One failed sign-in: one record, attempts = 1, with the time of the attempt.
    const record = list.locator('tbody tr');
    await expect(record).toHaveCount(1);
    await expect(record.locator('td.list-cell-name-attempts')).toHaveText('1');
    await expect(record.locator('td.list-cell-name-last_attempt_at')).toContainText(String(new Date().getFullYear()));
  });

  test('USR-32 impersonate a user, then stop impersonating', async ({ browser, page }) => {
    const login = uid('imp');
    const id = await createBackendUser(page, login, PASSWORD);
    // Own session: impersonation rewrites it, and the shared admin state must stay untouched.
    const fresh = await signInFresh(browser);
    const p = fresh.page;
    await expect(p).toHaveURL(/\/backend$/);
    await p.goto(`/backend/backend/users/update/${id}`);
    await p.locator('[data-request="onImpersonateUser"]').click();
    await confirmDialog(p);
    await expect(p).toHaveURL(/backend\/myaccount/);
    await expect(field(p, 'login')).toHaveValue(login);
    const notice = p.locator('.global-notice');
    await expect(notice).toContainText(`temporarily logged in as ${login}@example.test`);
    await notice.getByText('Stop impersonating').click();
    await expect(notice).toHaveCount(0);
    await p.goto('/backend/backend/myaccount');
    await expect(field(p, 'login')).toHaveValue('admin');
    await fresh.context.close();
  });

  test('USR-33 manual password reset mails a link that sets a new password', async ({ browser, page }) => {
    const login = uid('mpr');
    await createBackendUser(page, login, PASSWORD);
    const offset = mailLogOffset();
    await page.locator('[data-request="onManualPasswordReset"]').click();
    await confirmDialog(page);
    await expectFlashSuccess(page, 'An email has been sent to the user');
    await expect.poll(() => mailLogSince(offset)).toContain(`${login}@example.test`);
    let link = '';
    await expect
      .poll(() => (link = decodeMail(mailLogSince(offset)).match(/https?:\/\/[^\s"'<>)]+auth\/reset\/\d+\/\w+/)?.[0] ?? ''))
      .not.toBe('');
    const anon = await browser.newContext(anonymous);
    const p = await anon.newPage();
    await p.goto(link);
    await p.locator('input[name=password]').fill('Reset-Pass-789');
    await p.locator('button[type=submit]').click();
    await expect(p).toHaveURL(/auth\/signin/);
    await expectFlashSuccess(p);
    await anon.close();
    await expectCanSignIn(browser, login, 'Reset-Pass-789');
  });
});
