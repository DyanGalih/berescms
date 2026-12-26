import { test, expect, type Page } from '@playwright/test';
import { uid } from '../support/env';
import { anonymousState } from '../support/themes';

test.use({ storageState: anonymousState });

async function calculate(page: Page, a: string, op: string, b: string) {
  await page.locator('input[name=value1]').fill(a);
  await page.locator('select[name=operation]').selectOption(op);
  await page.locator('input[name=value2]').fill(b);
  await page.getByRole('button', { name: 'Calculate' }).click();
}

async function addTodo(page: Page, item: string) {
  await page.locator('#input-item').fill(item);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
}

test.describe('Public demo site', () => {
  test('PUB-01 home page renders the demo content inside the layout', async ({ page }) => {
    const res = await page.goto('/');
    expect(res?.status()).toBe(200);
    await expect(page).toHaveTitle('Winter CMS - Demonstration');
    await expect(page.getByRole('heading', { name: /Overview/ })).toBeVisible();
    await expect(page.locator('#layout-nav')).toContainText('Winter Demo');
    await expect(page.locator('#layout-footer')).not.toBeEmpty();
  });

  test('PUB-02 navigation links lead to the AJAX and plugin pages and back home', async ({ page }) => {
    await page.goto('/');
    const nav = page.locator('#layout-nav');
    await nav.getByRole('link', { name: 'AJAX framework' }).click();
    await expect(page).toHaveURL(/\/demo\/ajax$/);
    await expect(page.locator('h1')).toHaveText('AJAX framework');
    await nav.getByRole('link', { name: 'Plugin components' }).click();
    await expect(page).toHaveURL(/\/demo\/plugins$/);
    await expect(page.locator('h1')).toHaveText('Plugin components');
    await nav.getByRole('link', { name: 'Basic concepts' }).click();
    await expect(page).toHaveTitle('Winter CMS - Demonstration');
  });

  for (const [id, label, a, op, b, expected] of [
    ['PUB-03', 'adds', '15', '+', '5', '20'],
    ['PUB-04', 'subtracts', '15', '-', '40', '-25'],
    ['PUB-05', 'multiplies', '1.5', '*', '4', '6'],
    ['PUB-06', 'divides', '10', '/', '4', '2.5'],
  ]) {
    test(`${id} AJAX calculator ${label} and updates only the result partial`, async ({ page }) => {
      await page.goto('/demo/ajax');
      await expect(page.locator('#result')).toContainText('to find the answer');
      await page.evaluate(() => ((window as any).e2eNotReloaded = true));
      await calculate(page, a, op, b);
      await expect(page.locator('#result .label-success')).toHaveText(expected);
      expect(await page.evaluate(() => (window as any).e2eNotReloaded)).toBe(true);
    });
  }

  test('PUB-07 AJAX calculator gives no result for non-numeric input', async ({ page }) => {
    await page.goto('/demo/ajax');
    await calculate(page, '2', '+', '3');
    await expect(page.locator('#result .label-success')).toHaveText('5');
    await calculate(page, 'abc', '+', '3');
    await expect(page.locator('#result')).toContainText('to find the answer');
    await expect(page.locator('#result .label-success')).toHaveCount(0);
  });

  test('PUB-08 plugin todo component adds items and lets them be removed', async ({ page }) => {
    await page.goto('/demo/plugins');
    const items = page.locator('#result li');
    const first = uid('todo');
    const second = uid('todo');
    await addTodo(page, first);
    await expect(items).toHaveCount(1);
    await addTodo(page, second);
    await expect(items).toHaveCount(2);
    await items.filter({ hasText: first }).locator('button.close').click();
    await expect(items).toHaveCount(1);
    await expect(items).toContainText(second);
  });

  test('PUB-14 plugin todo component clears the input after an item is added', async ({ page }) => {
    await page.goto('/demo/plugins');
    await addTodo(page, uid('todo'));
    await expect(page.locator('#result li')).toHaveCount(1);
    await expect(page.locator('#input-item')).toHaveValue('');
  });

  test('PUB-09 plugin todo component rejects an empty item', async ({ page }) => {
    await page.goto('/demo/plugins');
    await addTodo(page, '');
    await expect(page.locator('body')).toContainText('You must specify an item to add to the To Do List.');
    await expect(page.locator('#result li')).toHaveCount(0);
  });

  test('PUB-15 plugin todo component keeps the listed items when an empty item is refused', async ({ page }) => {
    await page.goto('/demo/plugins');
    const items = page.locator('#result li');
    const first = uid('todo');
    await addTodo(page, first);
    await expect(items).toHaveCount(1);
    await addTodo(page, '');
    await expect(page.locator('body')).toContainText('You must specify an item to add to the To Do List.');
    await expect(items).toHaveCount(1);
    await expect(items).toContainText(first);
  });

  test('PUB-10 plugin todo component allows three items and refuses a fourth', async ({ page }) => {
    await page.goto('/demo/plugins');
    const items = page.locator('#result li');
    for (let i = 1; i <= 3; i++) {
      await addTodo(page, `item ${i}`);
      await expect(items).toHaveCount(i);
    }
    const dialog = page.waitForEvent('dialog', { timeout: 3000 }).then(async (d) => {
      const message = d.message();
      await d.accept();
      return message;
    }).catch(() => null);
    await addTodo(page, 'item 4');
    const native = await dialog;
    if (native) expect(native).toContain('Sorry only 3 items are allowed.');
    else await expect(page.locator('body')).toContainText('Sorry only 3 items are allowed.');
    await expect(items).toHaveCount(3);
  });

  for (const [id, label, url] of [
    ['PUB-11', 'the /404 page', '/404'],
    ['PUB-12', 'an unknown URL', `/no-such-page-${uid('u')}`],
  ]) {
    test(`${id} ${label} shows the theme Page not found page with status 404`, async ({ page }) => {
      const res = await page.goto(url);
      expect(res?.status()).toBe(404);
      await expect(page).toHaveTitle('Winter CMS - Page not found (404)');
      await expect(page.locator('h1')).toHaveText('Page not found');
    });
  }

  test('PUB-13 the /error page renders the theme error content', async ({ page }) => {
    const res = await page.goto('/error');
    expect(res?.status()).toBe(200); // debug instance; production answers 404 for a direct visit
    await expect(page).toHaveTitle('Winter CMS - Error page (500)');
    await expect(page.locator('h1')).toHaveText('Error');
  });
});
