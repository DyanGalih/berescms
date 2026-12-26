import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Browser, type Page, type Request } from '@playwright/test';
import { button, confirmDialog, expectFlashError, expectFlashSuccess, mailLogOffset, mailLogSince, signInFresh } from '../support/backend';
import { srcRoot, uid } from '../support/env';
import { freshUser, noRecords, openList, PASSWORD, rows, searchList, setLogSettings, sortBy, tick } from '../support/account-logs';

const anonymous = { cookies: [], origins: [] };

/* ------------------------------------------------------------------ Dashboard */

test.describe('Dashboard', () => {
  let user: Awaited<ReturnType<typeof freshUser>>;

  const widgets = (p: Page) => p.locator('[data-control=report-container] > li.item:not(.separator)');
  const titles = (p: Page) => p.locator('[data-control=report-container] > li.item .report-widget > h3');
  const widget = (p: Page, title: string) => widgets(p).filter({ has: p.locator('.report-widget > h3', { hasText: title }) });
  const defaults = ['Welcome', 'System status', 'Website'];

  async function openDashboard(p: Page) {
    await p.goto('/backend/backend');
    await expect(widgets(p).first()).toBeVisible();
  }

  async function manage(p: Page, item: string) {
    await p.locator('a.manage-widgets').click();
    await p.getByRole('menuitem', { name: item }).click();
  }

  const ajaxDone = (p: Page, handler: string) =>
    p.waitForResponse((r) => (r.request().headers()['x-winter-request-handler'] ?? '').endsWith(handler));

  async function removeWidget(p: Page, title: string) {
    await widget(p, title).hover();
    const done = ajaxDone(p, '::onRemoveWidget');
    await widget(p, title).locator('.close-widget').click();
    await confirmDialog(p);
    await done;
  }

  async function inspect(p: Page, title: string) {
    await widget(p, title).hover();
    await widget(p, title).locator('.edit-widget').click();
    const inspector = p.locator('.control-inspector');
    await expect(inspector).toBeVisible();
    return inspector;
  }

  test.beforeEach(async ({ browser, page }) => {
    user = await freshUser(browser, page, { superuser: true });
    await openDashboard(user.page);
  });

  test.afterEach(async () => {
    await user.context.close();
  });

  test('DSH-01 a new administrator sees the default widgets', async () => {
    await expect(titles(user.page)).toHaveText(defaults);
  });

  test('DSH-02 an added widget appears and persists', async () => {
    const p = user.page;
    await manage(p, 'Add widget');
    const popup = p.locator('.control-popup');
    await popup.locator('select[name=className]').selectOption('System\\ReportWidgets\\Status');
    await popup.locator('select[name=size]').selectOption('6');
    await popup.locator('button[type=submit]').click();
    await expect(widget(p, 'System status')).toHaveCount(2);
    await openDashboard(p);
    await expect(widgets(p)).toHaveCount(4);
    await expect(widget(p, 'System status')).toHaveCount(2);
    await expect(widgets(p).last()).toHaveClass(/width-6/);
  });

  test('DSH-03 adding without selecting a widget is rejected', async () => {
    const p = user.page;
    await manage(p, 'Add widget');
    await p.locator('.control-popup button[type=submit]').click();
    const alert = p.locator('.sweet-alert.visible');
    await expect(alert).toContainText('Please select a widget to add.');
    await alert.locator('button.confirm').click();
    await openDashboard(p);
    await expect(titles(p)).toHaveText(defaults);
  });

  test('DSH-04 a removed widget stays removed', async () => {
    const p = user.page;
    await removeWidget(p, 'Website');
    await openDashboard(p);
    await expect(titles(p)).toHaveText(['Welcome', 'System status']);
  });

  test('DSH-05 dragging a widget changes the order and persists', async () => {
    const p = user.page;
    const handle = widget(p, 'Website').locator('.drag-handle');
    await widget(p, 'Website').hover();
    const from = (await handle.boundingBox())!;
    const to = (await widget(p, 'Welcome').boundingBox())!;
    const done = ajaxDone(p, '::onSetWidgetOrders');
    await p.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await p.mouse.down();
    await p.mouse.move(to.x + 40, to.y + 10, { steps: 25 });
    await p.mouse.up();
    await done;
    await openDashboard(p);
    await expect(titles(p)).toHaveText(['Website', 'Welcome', 'System status']);
  });

  test('DSH-06 a widget title and width set in the inspector persist', async () => {
    const p = user.page;
    const title = uid('Title');
    const inspector = await inspect(p, 'Welcome');
    const titleInput = inspector.locator('tr[data-property=title] input');
    await titleInput.press('Control+a');
    await titleInput.pressSequentially(title);
    await inspector.locator('tr[data-property=ocWidgetWidth] select').selectOption('12');
    const done = ajaxDone(p, '::onUpdateWidget');
    await inspector.locator('.popover-head .close').click();
    await done;
    await openDashboard(p);
    await expect(widget(p, title)).toHaveCount(1);
    await expect(widget(p, title)).toHaveClass(/width-12/);
  });

  test('DSH-07 an empty widget title is rejected', async () => {
    const p = user.page;
    const inspector = await inspect(p, 'Welcome');
    const titleInput = inspector.locator('tr[data-property=title] input');
    await titleInput.press('Control+a');
    await titleInput.press('Backspace');
    await expect(titleInput).toHaveValue('');
    let updatePosted = false;
    const watchUpdates = (r: Request) => {
      if ((r.headers()['x-winter-request-handler'] ?? '').endsWith('::onUpdateWidget')) updatePosted = true;
    };
    p.on('request', watchUpdates);
    await inspector.locator('.popover-head .close').click();
    // The widget declares the title required, so the inspector refuses to close and nothing is saved.
    await expectFlashError(p, 'The Widget Title is required.');
    await expect(inspector).toHaveCount(1);
    p.off('request', watchUpdates);
    expect(updatePosted).toBe(false);
    await openDashboard(p);
    await expect(titles(p)).toHaveText(defaults);
  });

  test('DSH-08 reset layout restores the default widgets', async () => {
    const p = user.page;
    await removeWidget(p, 'Website');
    await openDashboard(p);
    await expect(widgets(p)).toHaveCount(2);

    await manage(p, 'Reset layout');
    await confirmDialog(p);
    await expectFlashSuccess(p, 'Layout has been reset');
    await expect(titles(p)).toHaveText(defaults);
    await openDashboard(p);
    await expect(titles(p)).toHaveText(defaults);
  });

  test('DSH-09 make default applies the layout to users without their own', async ({ browser, page }) => {
    const p = user.page;
    const second = await freshUser(browser, page, { superuser: true });

    await removeWidget(p, 'Website');
    await manage(p, 'Make default');
    await confirmDialog(p);
    await expectFlashSuccess(p);

    await openDashboard(second.page);
    await expect(titles(second.page)).toHaveText(['Welcome', 'System status']);
    await second.context.close();
  });
});

/* ------------------------------------------------------------------ Access log */

test.describe('Access logs', () => {
  const url = '/backend/backend/accesslogs';
  let login = '';
  const firstName = 'Accessor';

  test.beforeAll(async ({ browser }) => {
    const admin = await signInFresh(browser);
    await expect(admin.page).toHaveURL(/\/backend$/);
    const user = await freshUser(browser, admin.page, { firstName });
    login = user.login;
    await user.context.close();
    await admin.context.close();
  });

  const loginCells = (p: Page) => p.locator('.control-list td.list-cell-name-login');
  const times = async (p: Page) =>
    p.locator('.control-list td.list-cell-name-created_at time').evaluateAll((els) => els.map((e) => e.getAttribute('datetime')!));

  test('ALG-01 a sign-in is listed with login, name and email', async ({ page }) => {
    await openList(page, url);
    await searchList(page, login);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText(login);
    await expect(rows(page)).toContainText(firstName);
    await expect(rows(page)).toContainText(`${login}@example.test`);
  });

  test('ALG-02 a search without matches shows no records', async ({ page }) => {
    await openList(page, url);
    await searchList(page, uid('nobody'));
    await expect(noRecords(page)).toBeVisible();
    await expect(rows(page)).toHaveCount(0);
  });

  test('ALG-03 the list sorts by date in both directions', async ({ page }) => {
    await openList(page, url);
    await sortBy(page, 'created_at', 'asc');
    const ascending = await times(page);
    expect(ascending.length).toBeGreaterThan(1);
    expect(ascending).toEqual([...ascending].sort());
    await sortBy(page, 'created_at', 'desc');
    const descending = await times(page);
    expect(descending).toEqual([...descending].sort().reverse());
  });

  test('ALG-04 filtering by login shows only that user', async ({ browser }) => {
    // Filters are remembered per session, so use a session of its own.
    const { context, page } = await signInFresh(browser);
    await expect(page).toHaveURL(/\/backend$/);
    await openList(page, url);
    await page.locator('[data-scope-name=user]').click();
    const popover = page.locator('.control-popover');
    await popover.locator('input.filter-search-input').fill(login);
    await popover.locator('.filter-items a', { hasText: login }).click();
    await popover.locator('[data-filter-action=apply]').click();
    await expect(loginCells(page)).toHaveText([login]);
    await context.close();
  });

  test('ALG-05 filtering by a date range in the past shows no records', async ({ browser }) => {
    const { context, page } = await signInFresh(browser);
    await expect(page).toHaveURL(/\/backend$/);
    await openList(page, url);
    await expect(rows(page).first()).toBeVisible();
    await page.locator('[data-scope-name=created_at]').click();
    const popover = page.locator('.control-popover');
    await popover.locator('input[placeholder=After]').fill('1/1/2001');
    await popover.locator('input[placeholder=Before]').fill('1/31/2001');
    await popover.locator('input[placeholder=Before]').press('Tab');
    await popover.locator('[data-filter-action=filter]').click();
    await expect(noRecords(page)).toBeVisible();
    await context.close();
  });

  test('ALG-06 refresh shows a sign-in made after the page was opened', async ({ page, browser }) => {
    await openList(page, url);
    await searchList(page, login);
    await expect(rows(page)).toHaveCount(1);
    const session = await signInFresh(browser, login, PASSWORD);
    await expect(session.page).not.toHaveURL(/auth\/signin/);
    await session.context.close();
    await button(page, 'Refresh').click();
    await expect(rows(page)).toHaveCount(2);
  });
});

/* ------------------------------------------------------------------ Event log */

/** Trigger a password-restore mail; the log mail driver writes it as a system event naming the login. */
async function produceEvent(browser: Browser, adminPage: Page) {
  const user = await freshUser(browser, adminPage);
  await user.context.close();
  await requestRestore(browser, user.login);
  return user.login;
}

async function requestRestore(browser: Browser, login: string) {
  const context = await browser.newContext({ storageState: anonymous });
  const page = await context.newPage();
  const offset = mailLogOffset();
  await page.goto('/backend/backend/auth/restore');
  await page.locator('input[name=login]').fill(login);
  await page.locator('button[type=submit]').click();
  await expectFlashSuccess(page);
  await expect.poll(() => mailLogSince(offset)).toContain(`${login}@example.test`);
  await context.close();
}

test.describe.serial('Event log', () => {
  const url = '/backend/system/eventlogs';
  const eventRows = async (page: Page, login: string) => {
    await openList(page, url);
    await searchList(page, `${login}@example.test`);
    return rows(page).filter({ has: page.locator('td.list-cell-name-message') });
  };

  test('EVL-01 a system event is recorded and listed', async ({ page, browser }) => {
    await setLogSettings(page, { log_events: true });
    const user = await freshUser(browser, page);
    await user.context.close();
    // Creating the user already logged its invitation mail.
    await expect(await eventRows(page, user.login)).toHaveCount(1);
    await requestRestore(browser, user.login);
    await expect(await eventRows(page, user.login)).toHaveCount(2);
  });

  test('EVL-02 preview shows the full event', async ({ page, browser }) => {
    const login = await produceEvent(browser, page);
    const row = (await eventRows(page, login)).first();
    const id = await row.getAttribute('data-record-id');
    await row.locator('td.list-cell-name-message').click();
    await expect(page).toHaveURL(new RegExp(`eventlogs/preview/${id}$`));
    await expect(page.locator('.scoreboard')).toContainText(`#${id}`);
    await expect(page.locator('#layout-body')).toContainText(`${login}@example.test`);
  });

  test('EVL-03 a search without matches shows no records', async ({ page }) => {
    await openList(page, url);
    await searchList(page, uid('noevent'));
    await expect(noRecords(page)).toBeVisible();
  });

  test('EVL-04 refresh shows events recorded after the page was opened', async ({ page, browser, context }) => {
    const user = await freshUser(browser, page);
    await user.context.close();
    const matching = await eventRows(page, user.login);
    await expect(matching).toHaveCount(1);
    await requestRestore(browser, user.login);
    await button(page, 'Refresh').click();
    await expect(matching).toHaveCount(2);
  });

  test('EVL-05 the list sorts by id', async ({ page }) => {
    await openList(page, url);
    const ids = async () => (await rows(page).locator('td.list-cell-name-id').allInnerTexts()).map(Number);
    await sortBy(page, 'id', 'asc');
    const ascending = await ids();
    expect(ascending.length).toBeGreaterThan(1);
    expect(ascending).toEqual([...ascending].sort((a, b) => a - b));
    await sortBy(page, 'id', 'desc');
    const descending = await ids();
    expect(descending).toEqual([...descending].sort((a, b) => b - a));
    expect(descending[0]).toBeGreaterThan(ascending[0]);
  });

  test('EVL-06 delete selected removes only the selected events', async ({ page, browser }) => {
    const removed = await produceEvent(browser, page);
    const kept = await produceEvent(browser, page);
    // Each user has two events: the invitation mail and the restore mail.
    await expect(await eventRows(page, removed)).toHaveCount(2);
    await tick(page.locator('label[for=Lists-checkboxAll]'));
    await button(page, 'Delete selected').click();
    await expect(noRecords(page)).toBeVisible();
    await expect(await eventRows(page, removed)).toHaveCount(0);
    await expect(await eventRows(page, kept)).toHaveCount(2);
  });

  test('EVL-07 empty event log removes the recorded events', async ({ page, browser }) => {
    const login = await produceEvent(browser, page);
    await expect((await eventRows(page, login)).first()).toBeVisible();
    await openList(page, url);
    await button(page, 'Empty event log').click();
    await confirmDialog(page);
    await expectFlashSuccess(page, 'Event log emptied');
    await expect(await eventRows(page, login)).toHaveCount(0);
    await expect(noRecords(page)).toBeVisible();
  });

  test('EVL-08 nothing is recorded while event logging is off', async ({ page, browser }) => {
    await setLogSettings(page, { log_events: false });
    try {
      const login = await produceEvent(browser, page);
      await expect(await eventRows(page, login)).toHaveCount(0);
      await expect(noRecords(page)).toBeVisible();
    } finally {
      await setLogSettings(page, { log_events: true });
    }
  });
});

/* ------------------------------------------------------------------ Request log */

test.describe.serial('Request log', () => {
  const url = '/backend/system/requestlogs';

  async function hit(browser: Browser, pathname: string, referer?: string) {
    const context = await browser.newContext({ storageState: anonymous });
    const res = await context.request.get(pathname, referer ? { headers: { referer } } : {});
    expect(res.status()).toBe(404);
    await context.close();
  }

  async function find(page: Page, term: string) {
    await openList(page, url);
    await searchList(page, term);
  }

  const count = (page: Page) => rows(page).locator('td.list-cell-name-count');

  test('RQL-01 a 404 is not logged while request logging is off', async ({ page, browser }) => {
    await setLogSettings(page, { log_requests: false });
    const slug = uid('off');
    await hit(browser, `/${slug}`);
    await find(page, slug);
    await expect(noRecords(page)).toBeVisible();
  });

  test('RQL-02 a 404 is logged with status, URL and hit count', async ({ page, browser }) => {
    await setLogSettings(page, { log_requests: true });
    const slug = uid('miss');
    await hit(browser, `/${slug}`);
    await find(page, slug);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).locator('td.list-cell-name-status_code')).toHaveText('404');
    await expect(rows(page).locator('td.list-cell-name-url')).toContainText(`/${slug}`);
    await expect(count(page)).toHaveText('1');

    await hit(browser, `/${slug}`);
    await find(page, slug);
    await expect(rows(page)).toHaveCount(1);
    await expect(count(page)).toHaveText('2');
  });

  test('RQL-03 preview shows the URL and the referer', async ({ page, browser }) => {
    const slug = uid('ref');
    const referer = `http://referrer.example.test/${slug}-origin`;
    await hit(browser, `/${slug}`, referer);
    await find(page, slug);
    const id = await rows(page).getAttribute('data-record-id');
    await rows(page).locator('td.list-cell-name-url').click();
    await expect(page).toHaveURL(new RegExp(`requestlogs/preview/${id}$`));
    await expect(page.locator('.scoreboard')).toContainText(`#${id}`);
    await expect(page.locator('input[name="RequestLog[url]"], #layout-body').first()).toBeVisible();
    await expect(page.locator('#layout-body')).toContainText(referer);
    await expect(page.locator('#layout-body')).toContainText(`/${slug}`);
  });

  test('RQL-04 the list sorts by hit count', async ({ page, browser }) => {
    const prefix = uid('sort');
    await hit(browser, `/${prefix}-once`);
    await hit(browser, `/${prefix}-twice`);
    await hit(browser, `/${prefix}-twice`);
    await find(page, prefix);
    await expect(count(page)).toHaveText(['2', '1']);
    await sortBy(page, 'count', 'asc');
    await expect(count(page)).toHaveText(['1', '2']);
  });

  test('RQL-05 refresh shows a hit made after the page was opened', async ({ page, browser }) => {
    const slug = uid('late');
    await find(page, slug);
    await expect(noRecords(page)).toBeVisible();
    await hit(browser, `/${slug}`);
    await button(page, 'Refresh').click();
    await expect(rows(page)).toHaveCount(1);
  });

  test('RQL-06 delete selected removes only the selected entry', async ({ page, browser }) => {
    const prefix = uid('del');
    await hit(browser, `/${prefix}-a`);
    await hit(browser, `/${prefix}-b`);
    await find(page, prefix);
    await tick(rows(page).filter({ hasText: `${prefix}-a` }).locator('.list-checkbox label'));
    await button(page, 'Delete selected').click();
    await expect(rows(page)).toHaveCount(1);
    await find(page, prefix);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText(`${prefix}-b`);
  });

  test('RQL-07 empty request log removes all entries', async ({ page, browser }) => {
    await hit(browser, `/${uid('gone')}`);
    await openList(page, url);
    await button(page, 'Empty request log').click();
    await confirmDialog(page);
    await expectFlashSuccess(page, 'Request log emptied');
    await expect(noRecords(page)).toBeVisible();
    await page.reload();
    await expect(noRecords(page)).toBeVisible();
  });
});

/* ------------------------------------------------------------------ Theme log */

test.describe.serial('Theme log', () => {
  const url = '/backend/cms/themelogs';
  const theme = uid('e2elog');
  const themeDir = path.join(srcRoot, 'themes', theme);
  const page1 = uid('pg');

  const pageTab = (p: Page) => p.locator('#cms-master-tabs > .tab-content > .tab-pane.active');

  async function savePage(p: Page) {
    await pageTab(p).locator('[data-request=onSave]').first().click();
    await expectFlashSuccess(p);
  }

  async function createPage(p: Page, name: string, title: string) {
    await p.goto('/backend/cms');
    await p.locator('#cms-side-panel form[data-content-id=pages] [data-control=create-template]').click();
    await pageTab(p).locator('input[name="settings[title]"]').fill(title);
    await pageTab(p).locator('input[name="settings[url]"]').fill(`/${name}`);
    await pageTab(p).locator('input[name=fileName]').fill(name);
    await savePage(p);
  }

  async function openPage(p: Page, name: string) {
    await p.goto('/backend/cms');
    await p.locator(`#cms-side-panel li[data-item-path="${name}.htm"] > a`).click();
    await expect(pageTab(p).locator('input[name=fileName]')).toHaveValue(`${name}.htm`);
  }

  const entries = async (p: Page, term: string) => {
    await openList(p, url);
    await searchList(p, term);
    return rows(p);
  };

  test.beforeAll(async ({ browser }) => {
    const { context, page } = await signInFresh(browser);
    await expect(page).toHaveURL(/\/backend$/);
    await page.goto('/backend/cms/themes');
    await page.locator('a.create-new-theme').click();
    const popup = page.locator('.control-popup');
    await popup.locator('input[name="Theme[name]"]').fill(theme);
    await popup.locator('input[name="Theme[dir_name]"]').fill(theme);
    await popup.locator('li[data-value=empty]').click();
    await popup.locator('button[type=submit]').click();
    const item = page.locator(`#themeListItem-${theme}`);
    await item.locator('[data-request=onSetActiveTheme]').click();
    await expect(item).toHaveClass(/active/);
    await context.close();
  });

  test.afterAll(async ({ browser }) => {
    const { context, page } = await signInFresh(browser);
    await expect(page).toHaveURL(/\/backend$/);
    await page.goto('/backend/cms/themes');
    const demo = page.locator('#themeListItem-demo');
    const activate = demo.locator('[data-request=onSetActiveTheme]');
    if (await activate.count()) {
      await activate.click();
      await expect(demo).toHaveClass(/active/);
    }
    await context.close();
    fs.rmSync(themeDir, { recursive: true, force: true });
  });

  test('THL-01 theme changes are not logged while theme logging is off', async ({ page }) => {
    await setLogSettings(page, { log_theme: false });
    const name = uid('quiet');
    await createPage(page, name, 'Quiet page');
    await expect(await entries(page, name)).toHaveCount(0);
    await expect(noRecords(page)).toBeVisible();
  });

  test('THL-02 creating a page is logged with template, user and theme', async ({ page }) => {
    await setLogSettings(page, { log_theme: true });
    await createPage(page, page1, 'Logged page');
    const list = await entries(page, page1);
    await expect(list).toHaveCount(1);
    await expect(list.locator('td.list-cell-name-any_template')).toContainText(`pages/${page1}.htm`);
    await expect(list.locator('td.list-cell-name-user')).toContainText('Admin Person');
    await expect(list.locator('td.list-cell-name-theme_name')).toContainText(theme);
  });

  test('THL-03 preview of a creation shows the new content', async ({ page }) => {
    const list = await entries(page, page1);
    await list.locator('td.list-cell-name-any_template').click();
    await expect(page).toHaveURL(/themelogs\/preview\/\d+$/);
    await expect(page.locator('.callout')).toContainText(/created/i);
    await expect(page.locator('.scoreboard')).toContainText(theme);
    await expect(page.locator('.scoreboard')).toContainText('Admin Person');
    await page.locator('.nav-tabs a', { hasText: 'New value' }).click();
    await expect(page.locator('#layout-body .tab-pane.active')).toContainText(`pages/${page1}.htm`);
    await expect(page.locator('#layout-body .tab-pane.active')).toContainText('Logged page');
  });

  test('THL-04 updating a page is logged with old and new values', async ({ page }) => {
    await openPage(page, page1);
    await pageTab(page).locator('input[name="settings[title]"]').fill('Renamed page');
    await savePage(page);
    const list = await entries(page, page1);
    await expect(list).toHaveCount(2);
    await sortBy(page, 'created_at', 'desc');
    await list.first().locator('td.list-cell-name-any_template').click();
    await expect(page.locator('.callout')).toContainText(/updated/i);
    await page.locator('.nav-tabs a', { hasText: 'Old value' }).click();
    await expect(page.locator('#layout-body .tab-pane.active')).toContainText('Logged page');
    await page.locator('.nav-tabs a', { hasText: 'New value' }).click();
    await expect(page.locator('#layout-body .tab-pane.active')).toContainText('Renamed page');
  });

  test('THL-05 deleting a page is logged', async ({ page }) => {
    await openPage(page, page1);
    await pageTab(page).locator('[data-request=onDelete]').first().click();
    await confirmDialog(page);
    await expect(page.locator(`#cms-side-panel li[data-item-path="${page1}.htm"]`)).toHaveCount(0);
    const list = await entries(page, page1);
    await expect(list).toHaveCount(3);
    await sortBy(page, 'created_at', 'desc');
    await list.first().locator('td.list-cell-name-any_template').click();
    await expect(page.locator('.callout')).toContainText(/deleted/i);
  });

  test('THL-06 filtering by user keeps that user\'s changes', async ({ browser }) => {
    const { context, page } = await signInFresh(browser);
    await expect(page).toHaveURL(/\/backend$/);
    await openList(page, url);
    await expect(rows(page).first()).toBeVisible();
    const total = await rows(page).count();
    await page.locator('[data-scope-name=user]').click();
    const popover = page.locator('.control-popover');
    await popover.locator('.filter-items a', { hasText: /^admin$/ }).click();
    const applied = page.waitForResponse((r) => (r.request().headers()['x-winter-request-handler'] ?? '').endsWith('::onFilterUpdate'));
    await popover.locator('[data-filter-action=apply]').click();
    await applied;
    await expect(rows(page)).toHaveCount(total);
    await expect(rows(page).locator('td.list-cell-name-user')).toHaveText(Array(total).fill('Admin Person'));
    await context.close();
  });

  test('THL-07 delete selected removes only the selected entry', async ({ page }) => {
    const list = await entries(page, page1);
    await expect(list).toHaveCount(3);
    await tick(list.first().locator('.list-checkbox label'));
    await button(page, 'Delete selected').click();
    await expect(list).toHaveCount(2);
    await expect(await entries(page, page1)).toHaveCount(2);
  });

  test('THL-08 empty theme log removes all entries', async ({ page }) => {
    await openList(page, url);
    await button(page, 'Empty theme log').click();
    await confirmDialog(page);
    await expectFlashSuccess(page, 'Theme log emptied');
    await expect(noRecords(page)).toBeVisible();
    await page.reload();
    await expect(noRecords(page)).toBeVisible();
  });
});
