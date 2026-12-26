import { expect, type Browser, type Locator, type Page } from '@playwright/test';
import zlib from 'node:zlib';
import { button, createBackendUser, expectFlashSuccess, signInFresh } from './backend';
import { uid } from './env';

export const PASSWORD = 'Initial-Pass-1';

/** Create a throwaway user (optionally superuser) with the admin page and sign in as them. */
export async function freshUser(browser: Browser, adminPage: Page, opts: { superuser?: boolean; firstName?: string } = {}) {
  const login = uid('al');
  const id = await createBackendUser(adminPage, login, PASSWORD, { firstName: opts.firstName });
  if (opts.superuser) {
    await adminPage.locator('[data-field-name=is_superuser] .custom-switch').click();
    await expect(adminPage.locator('input[type=checkbox][name="User[is_superuser]"]')).toBeChecked();
    await button(adminPage, 'Save').click();
    await expectFlashSuccess(adminPage);
  }
  const { context, page } = await signInFresh(browser, login, PASSWORD);
  await expect(page).not.toHaveURL(/auth\/signin/);
  return { id, login, context, page };
}

/** Flip a Winter on/off switch to the wanted state. */
export async function setSwitch(page: Page, name: string, on: boolean) {
  const box = page.locator(`input[type=checkbox][name="${name}"]`);
  if ((await box.isChecked()) !== on) {
    await page.locator('label.custom-switch', { has: box }).click();
  }
  await expect(box).toBeChecked({ checked: on });
}

/** Settings › Log settings. Only the given switches are changed. */
export async function setLogSettings(page: Page, values: Partial<Record<'log_requests' | 'log_theme' | 'log_events', boolean>>) {
  await page.goto('/backend/system/settings/update/winter/system/log_settings');
  for (const [key, on] of Object.entries(values)) {
    await setSwitch(page, `LogSetting[${key}]`, on!);
  }
  await button(page, 'Save').click();
  await expectFlashSuccess(page);
}

/** Data rows of the backend list on the page (the "no records" row excluded). */
export const rows = (page: Page) => page.locator('.control-list tbody tr:not(.no-data)');
export const noRecords = (page: Page) => page.locator('.control-list tbody tr.no-data');

/** Type a list search term and wait for the list AJAX response. */
export async function searchList(page: Page, term: string) {
  const done = page.waitForResponse((r) => (r.request().headers()['x-winter-request-handler'] ?? '').endsWith('::onSubmit'));
  await page.locator('input[name="listToolbarSearch[term]"]').fill(term);
  await done;
}

/** Click a sortable column header until it shows the wanted direction (a header click toggles it). */
export async function sortBy(page: Page, column: string, direction: 'asc' | 'desc') {
  const th = page.locator(`.control-list th.list-cell-name-${column}`);
  const wanted = new RegExp(`(^| )sort-${direction}( |$)`);
  for (let click = 0; click < 2; click++) {
    const done = page.waitForResponse((r) => (r.request().headers()['x-winter-request-handler'] ?? '').endsWith('::onSort'));
    await th.locator('a').click();
    await done;
    await expect(th).toHaveClass(/(^| )active( |$)/);
    if (wanted.test((await th.getAttribute('class'))!)) break;
  }
  await expect(th).toHaveClass(wanted);
}

/**
 * Tick a list checkbox. Winter draws the box with CSS on a zero-sized label, which Playwright
 * treats as invisible, so the click event is sent to the label itself.
 */
export async function tick(label: Locator) {
  await label.dispatchEvent('click');
}

/** A solid-colour PNG of the given size, generated so no binary fixture is needed. */
export function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  const line = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x55)]);
  const pixels = Buffer.concat(Array.from({ length: height }, () => line));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Open a backend list without the search term the session remembers from an earlier visit. */
export async function openList(page: Page, url: string) {
  await page.goto(url);
  const input = page.locator('input[name="listToolbarSearch[term]"]');
  await expect(input).toBeVisible();
  if ((await input.inputValue()) !== '') {
    await searchList(page, '');
    await page.goto(url);
    await expect(input).toHaveValue('');
  }
}
