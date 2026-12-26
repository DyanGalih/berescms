import { test, expect, type Locator, type Page } from '@playwright/test';
import { uid } from '../support/env';
import { button, createBackendUser, expectFlashError, expectFlashSuccess } from '../support/backend';
import { bypassBrowserValidation, deleteCurrentRecord, rowBy, rows, saveForm, search, tab } from '../support/users';

const PASSWORD = 'Valid-Pass-123';
/** An empty record's user count; whether it must read "0" is asserted only by ROL-13 and GRP-10. */
const NO_USERS = /^\s*0?\s*$/;

type Kind = 'userroles' | 'usergroups';
const model = { userroles: 'UserRole', usergroups: 'UserGroup' } as const;
const label = { userroles: 'Role', usergroups: 'Group' } as const;

const input = (page: Page, kind: Kind, name: string) => page.locator(`[name="${model[kind]}[${name}]"]`);

async function openCreate(page: Page, kind: Kind, name: string, code?: string) {
  await page.goto(`/backend/backend/${kind}/create`);
  await input(page, kind, 'name').fill(name);
  // The role code is preset from the name after a short delay; let it land before overriding it.
  if (kind === 'userroles' && name) await expect(input(page, kind, 'code')).not.toHaveValue('');
  if (code !== undefined) await input(page, kind, 'code').fill(code);
}

async function create(page: Page, kind: Kind, name: string, code?: string) {
  await openCreate(page, kind, name, code);
  await button(page, 'Create').click();
  await expectFlashSuccess(page, `${label[kind]} created`);
  await expect(page).toHaveURL(new RegExp(`${kind}/update/\\d+`));
  return Number(page.url().match(/update\/(\d+)/)![1]);
}

async function expectRejected(page: Page, kind: Kind, message: RegExp) {
  await button(page, 'Create').click();
  await expectFlashError(page, message);
  await expect(page).toHaveURL(new RegExp(`${kind}/create`));
}

async function expectListCount(page: Page, kind: Kind, term: string, count: number) {
  await page.goto(`/backend/backend/${kind}`);
  await search(page, term);
  await expect(rows(page)).toHaveCount(count);
}

/**
 * Tick a list row's checkbox. The input sits off-screen and its label has no box of its own (the square is a CSS
 * pseudo-element), so neither can be pointer-clicked by locator; dispatch the click on the label instead.
 */
async function tickRow(row: Locator) {
  const box = row.locator('.list-checkbox input[type=checkbox]');
  await row.locator('.list-checkbox label').dispatchEvent('click');
  await expect(box).toBeChecked();
}

const uniqueShort = () => Math.random().toString(36).slice(2, 4).padEnd(2, 'q');

test.describe('Backend user roles', () => {
  test('ROL-01 create a role and see it in the list and in search', async ({ page }) => {
    const name = uid('Role ');
    await page.goto('/backend/backend/userroles/create');
    await input(page, 'userroles', 'name').pressSequentially(name);
    await expect(input(page, 'userroles', 'code')).toHaveValue(name.toLowerCase().replace(/ /g, '-'));
    await input(page, 'userroles', 'description').fill('Created by ROL-01');
    await button(page, 'Create').click();
    await expectFlashSuccess(page, 'Role created');
    await expectListCount(page, 'userroles', name, 1);
    await expect(rowBy(page, 'name', name).locator('td.list-cell-name-description')).toHaveText('Created by ROL-01');
    await expect(rowBy(page, 'name', name).locator('td.list-cell-name-users_count')).toHaveText(NO_USERS);
    await expectListCount(page, 'userroles', uid('absent'), 0);
  });

  test('ROL-02 updated role fields persist after reload', async ({ page }) => {
    const id = await create(page, 'userroles', uid('Role '));
    const renamed = uid('Renamed ');
    const code = uid('code');
    await input(page, 'userroles', 'name').fill(renamed);
    await input(page, 'userroles', 'code').fill(code);
    await input(page, 'userroles', 'description').fill('Updated text');
    await saveForm(page, /Role updated/);
    await page.goto(`/backend/backend/userroles/update/${id}`);
    await expect(input(page, 'userroles', 'name')).toHaveValue(renamed);
    await expect(input(page, 'userroles', 'code')).toHaveValue(code);
    await expect(input(page, 'userroles', 'description')).toHaveValue('Updated text');
  });

  test('ROL-03 delete a role removes it from the list', async ({ page }) => {
    const name = uid('Role ');
    await create(page, 'userroles', name);
    await expectListCount(page, 'userroles', name, 1);
    await rowBy(page, 'name', name).locator('td.list-cell-name-name').click();
    await deleteCurrentRecord(page, /Role deleted/);
    await expectListCount(page, 'userroles', name, 0);
  });

  test('ROL-04 missing role name is rejected', async ({ page }) => {
    const code = uid('noname');
    await openCreate(page, 'userroles', '', code);
    await bypassBrowserValidation(page);
    await expectRejected(page, 'userroles', /name field is required/i);
    await page.goto('/backend/backend/userroles');
    await search(page, code);
    await expect(rows(page)).toHaveCount(0);
  });

  test('ROL-05 role name of 1 character is rejected, 2 accepted', async ({ page }) => {
    await openCreate(page, 'userroles', 'k', uid('c'));
    await expectRejected(page, 'userroles', /name.*between 2 and 128/i);
    const two = uniqueShort();
    const id = await create(page, 'userroles', two, uid('c'));
    await page.goto(`/backend/backend/userroles/update/${id}`);
    await expect(input(page, 'userroles', 'name')).toHaveValue(two);
  });

  test('ROL-06 role name of 129 characters is rejected, 128 accepted', async ({ page }) => {
    const base = uid('R');
    await openCreate(page, 'userroles', base.padEnd(129, 'x'), uid('c'));
    await expectRejected(page, 'userroles', /name.*between 2 and 128/i);
    const max = base.padEnd(128, 'x');
    const id = await create(page, 'userroles', max, uid('c'));
    await page.goto(`/backend/backend/userroles/update/${id}`);
    await expect(input(page, 'userroles', 'name')).toHaveValue(max);
  });

  test('ROL-07 duplicate role name is rejected', async ({ page }) => {
    const name = uid('Role ');
    await create(page, 'userroles', name);
    await openCreate(page, 'userroles', name, uid('other'));
    await expectRejected(page, 'userroles', /name has already been taken/i);
    await expectListCount(page, 'userroles', name, 1);
  });

  test('ROL-08 duplicate role code is rejected', async ({ page }) => {
    const code = uid('code');
    await create(page, 'userroles', uid('Role '), code);
    const second = uid('Second ');
    await openCreate(page, 'userroles', second, code);
    await expectRejected(page, 'userroles', /code has already been taken/i);
    await expectListCount(page, 'userroles', second, 0);
  });

  test('ROL-09 role code is optional for more than one role', async ({ page }) => {
    for (const name of [uid('Blank '), uid('Blank ')]) {
      const id = await create(page, 'userroles', name, '');
      await page.goto(`/backend/backend/userroles/update/${id}`);
      await expect(input(page, 'userroles', 'code')).toHaveValue('');
    }
  });

  test('ROL-10 selected role permissions are saved, shown and can be removed', async ({ page }) => {
    await openCreate(page, 'userroles', uid('Role '));
    await tab(page, 'Permissions').click();
    const boxes = page.locator('input[type=checkbox][name^="UserRole[permissions]["]');
    const first = (await boxes.nth(0).getAttribute('name'))!;
    const second = (await boxes.nth(1).getAttribute('name'))!;
    const box = (name: string) => page.locator(`input[type=checkbox][name="${name}"]`);
    const toggle = async (name: string) => page.locator(`label[for="${await box(name).getAttribute('id')}"]`).click();
    await toggle(first);
    await button(page, 'Create').click();
    await expectFlashSuccess(page, 'Role created');
    await expect(page).toHaveURL(/userroles\/update\/\d+/);
    const url = page.url();

    await page.goto(url);
    await tab(page, 'Permissions').click();
    await expect(box(first)).toBeChecked();
    await expect(box(second)).not.toBeChecked();
    await toggle(first);
    await toggle(second);
    await saveForm(page, /Role updated/);
    await page.goto(url);
    await tab(page, 'Permissions').click();
    await expect(box(first)).not.toBeChecked();
    await expect(box(second)).toBeChecked();
  });

  test('ROL-11 system role code and permissions are read-only', async ({ page }) => {
    await page.goto('/backend/backend/userroles');
    await search(page, 'Publisher');
    await rowBy(page, 'name', 'Publisher').locator('td.list-cell-name-name').click();
    await expect(input(page, 'userroles', 'code')).toHaveValue('publisher');
    await expect(input(page, 'userroles', 'code')).toBeDisabled();
    await tab(page, 'Permissions').click();
    await expect(page.locator('[data-field-name="permissions"] .permissioneditor')).toHaveClass(/control-disabled/);

    // Positive neighbour: a custom role stays editable.
    await create(page, 'userroles', uid('Role '));
    await expect(input(page, 'userroles', 'code')).toBeEnabled();
  });

  test('ROL-12 add and remove a user from the role page', async ({ page }) => {
    const login = uid('member');
    await createBackendUser(page, login, PASSWORD);
    const name = uid('Role ');
    const id = await create(page, 'userroles', name);
    await tab(page, 'Administrators').click();
    const relation = page.locator('[data-field-name="_users"]');
    await expect(relation).toContainText('There are no records in this view.');
    await relation.locator('[data-request="onRelationButtonAdd"], a, button').filter({ hasText: /^\s*Add\b/ }).first().click();
    const modal = page.locator('.control-popup .modal-content');
    const candidate = modal.locator('tbody tr').filter({ hasText: login });
    await tickRow(candidate);
    await modal.locator('[data-request="onRelationManageAdd"]').click();
    await expect(modal).toBeHidden();
    await expect(relation.locator('tbody tr').filter({ hasText: login })).toBeVisible();
    await expectListCount(page, 'userroles', name, 1);
    await expect(rowBy(page, 'name', name).locator('td.list-cell-name-users_count')).toHaveText('1');

    await page.goto(`/backend/backend/userroles/update/${id}`);
    await tab(page, 'Administrators').click();
    await tickRow(relation.locator('tbody tr').filter({ hasText: login }));
    await relation.locator('[data-request="onRelationButtonRemove"]').click();
    await expect(relation).toContainText('There are no records in this view.');
    await expectListCount(page, 'userroles', name, 1);
    await expect(rowBy(page, 'name', name).locator('td.list-cell-name-users_count')).toHaveText(NO_USERS);
  });

  test('ROL-13 a role with no users shows a user count of 0', async ({ page }) => {
    const name = uid('Role ');
    await create(page, 'userroles', name);
    await expectListCount(page, 'userroles', name, 1);
    await expect(rowBy(page, 'name', name).locator('td.list-cell-name-users_count')).toHaveText('0');
  });
});

test.describe('Backend user groups', () => {
  test('GRP-01 create a group and see it in the list and in search', async ({ page }) => {
    const name = uid('Group ');
    await openCreate(page, 'usergroups', name, uid('gc'));
    await input(page, 'usergroups', 'description').fill('Created by GRP-01');
    await button(page, 'Create').click();
    await expectFlashSuccess(page, 'Group created');
    await expectListCount(page, 'usergroups', name, 1);
    await expect(rowBy(page, 'name', name).locator('td.list-cell-name-description')).toHaveText('Created by GRP-01');
    await expect(rowBy(page, 'name', name).locator('td.list-cell-name-users_count')).toHaveText(NO_USERS);
    await expectListCount(page, 'usergroups', uid('absent'), 0);
  });

  test('GRP-02 updated group fields persist after reload', async ({ page }) => {
    const id = await create(page, 'usergroups', uid('Group '));
    const renamed = uid('Renamed ');
    const code = uid('gc');
    await input(page, 'usergroups', 'name').fill(renamed);
    await input(page, 'usergroups', 'code').fill(code);
    await input(page, 'usergroups', 'description').fill('Updated text');
    await saveForm(page, /Group updated/);
    await page.goto(`/backend/backend/usergroups/update/${id}`);
    await expect(input(page, 'usergroups', 'name')).toHaveValue(renamed);
    await expect(input(page, 'usergroups', 'code')).toHaveValue(code);
    await expect(input(page, 'usergroups', 'description')).toHaveValue('Updated text');
  });

  test('GRP-03 delete a group removes it from the list and from its members', async ({ page }) => {
    const name = uid('Group ');
    const groupId = await create(page, 'usergroups', name);
    const login = uid('gdel');
    const userId = await createBackendUser(page, login, PASSWORD);
    await tab(page, 'Groups').click();
    await page.getByText(name, { exact: true }).click();
    await saveForm(page, /Administrator updated/);
    await page.goto(`/backend/backend/usergroups/update/${groupId}`);
    await deleteCurrentRecord(page, /Group deleted/);
    await expectListCount(page, 'usergroups', name, 0);
    await page.goto(`/backend/backend/users/update/${userId}`);
    await expect(page.locator('input[name="User[login]"]')).toHaveValue(login);
    await tab(page, 'Groups').click();
    await expect(page.getByLabel(name, { exact: true })).toHaveCount(0);
  });

  test('GRP-04 missing group name is rejected', async ({ page }) => {
    const code = uid('noname');
    await openCreate(page, 'usergroups', '', code);
    await bypassBrowserValidation(page);
    await expectRejected(page, 'usergroups', /name field is required/i);
    await page.goto('/backend/backend/usergroups');
    await search(page, code);
    await expect(rows(page)).toHaveCount(0);
  });

  test('GRP-05 group name of 1 character is rejected, 2 accepted', async ({ page }) => {
    await openCreate(page, 'usergroups', 'k');
    await expectRejected(page, 'usergroups', /name.*between 2 and 128/i);
    const two = uniqueShort();
    const id = await create(page, 'usergroups', two);
    await page.goto(`/backend/backend/usergroups/update/${id}`);
    await expect(input(page, 'usergroups', 'name')).toHaveValue(two);
  });

  test('GRP-06 group name of 129 characters is rejected, 128 accepted', async ({ page }) => {
    const base = uid('G');
    await openCreate(page, 'usergroups', base.padEnd(129, 'x'));
    await expectRejected(page, 'usergroups', /name.*between 2 and 128/i);
    const max = base.padEnd(128, 'x');
    const id = await create(page, 'usergroups', max);
    await page.goto(`/backend/backend/usergroups/update/${id}`);
    await expect(input(page, 'usergroups', 'name')).toHaveValue(max);
  });

  test('GRP-07 duplicate group name is rejected', async ({ page }) => {
    const name = uid('Group ');
    await create(page, 'usergroups', name);
    await openCreate(page, 'usergroups', name);
    await expectRejected(page, 'usergroups', /name has already been taken/i);
    await expectListCount(page, 'usergroups', name, 1);
  });

  test('GRP-08 assigning a user to a group updates the user count', async ({ page }) => {
    const name = uid('Group ');
    await create(page, 'usergroups', name);
    const login = uid('gmem');
    const userId = await createBackendUser(page, login, PASSWORD);
    await tab(page, 'Groups').click();
    await page.getByText(name, { exact: true }).click();
    await saveForm(page, /Administrator updated/);
    await expectListCount(page, 'usergroups', name, 1);
    await expect(rowBy(page, 'name', name).locator('td.list-cell-name-users_count')).toHaveText('1');

    await page.goto(`/backend/backend/users/update/${userId}`);
    await tab(page, 'Groups').click();
    await expect(page.getByLabel(name, { exact: true })).toBeChecked();
    await page.getByText(name, { exact: true }).click();
    await saveForm(page, /Administrator updated/);
    await expectListCount(page, 'usergroups', name, 1);
    await expect(rowBy(page, 'name', name).locator('td.list-cell-name-users_count')).toHaveText(NO_USERS);
  });

  test('GRP-09 a default group takes existing users and is preselected for new ones', async ({ page }) => {
    const existing = uid('pre');
    const existingId = await createBackendUser(page, existing, PASSWORD);
    const plain = uid('Plain ');
    await create(page, 'usergroups', plain);
    const name = uid('Default ');
    await openCreate(page, 'usergroups', name);
    await page.locator('[data-field-name="is_new_user_default"] .custom-switch').click();
    await button(page, 'Create').click();
    await expectFlashSuccess(page, 'Group created');
    await expect(page).toHaveURL(/usergroups\/update\/\d+/);
    const url = page.url();
    try {
      await page.goto(`/backend/backend/users/update/${existingId}`);
      await tab(page, 'Groups').click();
      await expect(page.getByLabel(name, { exact: true })).toBeChecked();
      await expect(page.getByLabel(plain, { exact: true })).not.toBeChecked();

      await page.goto('/backend/backend/users/create');
      await tab(page, 'Groups').click();
      await expect(page.getByLabel(name, { exact: true })).toBeChecked();
      await expect(page.getByLabel(plain, { exact: true })).not.toBeChecked();
    } finally {
      // Removes the memberships this default group added (including the seeded admin's).
      await page.goto(url);
      await deleteCurrentRecord(page, /Group deleted/);
    }
  });

  test('GRP-10 a group with no users shows a user count of 0', async ({ page }) => {
    const name = uid('Group ');
    await create(page, 'usergroups', name);
    await expectListCount(page, 'usergroups', name, 1);
    await expect(rowBy(page, 'name', name).locator('td.list-cell-name-users_count')).toHaveText('0');
  });
});
