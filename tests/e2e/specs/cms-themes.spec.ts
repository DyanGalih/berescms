import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { button, confirmDialog, expectFlashError, expectFlashSuccess } from '../support/backend';
import {
  activate, asVisitor, card, fixtureTheme, gotoThemes, homePage, makeZip, manage, openCreateForm, popup,
  readThemeFile, removeCreatedThemes, submitCreate, themeExists, themeName, themePath, track, untick, zipEntries,
} from '../support/themes';

const MAINTENANCE_URL = '/backend/system/settings/update/winter/cms/maintenance_settings';

test.afterAll(async ({ browser }) => {
  const context = await browser.newContext();
  try {
    await activate(await context.newPage(), 'demo');
  } finally {
    await context.close();
    removeCreatedThemes();
  }
});

test.describe('Themes: list and activation', () => {
  test.afterEach(async ({ page }) => activate(page, 'demo'));

  test('THM-01 theme list shows the demo theme as active without a Delete action', async ({ page }) => {
    await activate(page, 'demo');
    const demo = card(page, 'demo');
    await expect(demo.locator('h3')).toHaveText('Demo');
    await expect(demo).toContainText('Winter CMS');
    await expect(demo.getByRole('button', { name: /Activate/ })).toBeDisabled();
    await demo.locator('button[data-toggle="dropdown"]').click();
    const menu = page.locator('.dropdown-menu:visible');
    await expect(menu).toContainText('Duplicate');
    await expect(menu).not.toContainText('Delete');
  });

  test('THM-02 activating another theme changes what the public home page renders', async ({ page, browser }) => {
    const dir = fixtureTheme();
    await activate(page, dir);
    await expect(card(page, 'demo')).not.toHaveClass(/\bactive\b/);
    await page.reload();
    await expect(card(page, dir)).toHaveClass(/\bactive\b/);
    await asVisitor(browser, async (visitor) => {
      await visitor.goto('/');
      await expect(visitor.locator('h1')).toHaveText(`Home of ${dir}`);
    });
    await activate(page, 'demo');
    await asVisitor(browser, async (visitor) => {
      await visitor.goto('/');
      await expect(visitor).toHaveTitle('Winter CMS - Demonstration');
      await expect(visitor.locator('body')).not.toContainText(`Home of ${dir}`);
    });
  });
});

test.describe('Themes: create', () => {
  test.afterEach(async ({ page }) => activate(page, 'demo'));

  test('THM-03 create an empty theme writes its directory skeleton and properties', async ({ page }) => {
    const dir = themeName();
    await openCreateForm(page);
    await submitCreate(page, { name: `Name ${dir}`, dir, scaffold: 'empty', description: `About ${dir}` });
    await expectFlashSuccess(page, 'Theme created!');
    await gotoThemes(page);
    await expect(card(page, dir).locator('h3')).toHaveText(`Name ${dir}`);
    await expect(card(page, dir)).toContainText(`About ${dir}`);
    for (const sub of ['assets', 'content', 'layouts', 'pages', 'partials', 'theme.yaml']) {
      expect(fs.existsSync(themePath(dir, sub)), sub).toBe(true);
    }
  });

  test('THM-04 create a LESS scaffold theme that serves its home page once activated', async ({ page, browser }) => {
    const dir = themeName();
    await openCreateForm(page);
    await submitCreate(page, { name: `Less ${dir}`, dir, scaffold: 'less' });
    await expectFlashSuccess(page, 'Theme created!');
    await activate(page, dir);
    await asVisitor(browser, async (visitor) => {
      const res = await visitor.goto('/');
      expect(res?.status()).toBe(200);
      await expect(visitor.locator('h1')).toHaveText('Home Page');
    });
  });

  test('THM-05 create a scaffold theme with an underscore in the directory name', async ({ page }) => {
    const base = themeName();
    const dir = track(`${base}_x`);
    track(`${base}-x`); // the scaffold generator may slug the name; remove that too
    await openCreateForm(page);
    await submitCreate(page, { name: `Under ${dir}`, dir, scaffold: 'less' });
    await expectFlashSuccess(page, 'Theme created!');
    expect(themeExists(dir)).toBe(true);
    await gotoThemes(page);
    await expect(card(page, dir).locator('h3')).toHaveText(`Under ${dir}`);
  });

  test('THM-06 create without a name is rejected', async ({ page }) => {
    const dir = themeName();
    await openCreateForm(page);
    await submitCreate(page, { name: '   ', dir, scaffold: 'empty' });
    await expectFlashError(page, 'Please specify a name for the theme.');
    expect(themeExists(dir)).toBe(false);
  });

  test('THM-07 create with an invalid directory name is rejected', async ({ page }) => {
    const base = themeName();
    const dir = `${base} bad.name`;
    await openCreateForm(page);
    await submitCreate(page, { name: 'Bad directory', dir, scaffold: 'empty' });
    await expectFlashError(page, 'Name can contain only digits, Latin letters');
    expect(themeExists(dir)).toBe(false);
  });

  test('THM-08 create into an existing directory is rejected and leaves it untouched', async ({ page }) => {
    const dir = fixtureTheme();
    await openCreateForm(page);
    await submitCreate(page, { name: 'Takeover', dir, scaffold: 'empty' });
    await expectFlashError(page, 'Desired theme directory already exists.');
    expect(readThemeFile(dir, 'theme.yaml')).toBe(`name: ${dir}\n`);
  });
});

async function duplicate(page: Page, source: string, target: string) {
  await manage(page, source, 'Duplicate');
  const input = page.locator('#themeDuplicateForm input[name="new_dir_name"]');
  await input.fill(target);
  await popup(page).locator('button[type="submit"]').click();
}

test.describe('Themes: duplicate, properties, delete', () => {
  test('THM-09 duplicating the demo theme creates a named copy with the same files', async ({ page }) => {
    const dir = themeName();
    await gotoThemes(page);
    await duplicate(page, 'demo', dir);
    await expectFlashSuccess(page, 'Theme duplicated!');
    await gotoThemes(page);
    await expect(card(page, dir).locator('h3')).toHaveText('Demo - Copy');
    expect(readThemeFile(dir, 'pages/home.htm')).toBe(readThemeFile('demo', 'pages/home.htm'));
    await expect(card(page, 'demo').locator('h3')).toHaveText('Demo');
  });

  test('THM-10 duplicate with an invalid directory name is rejected', async ({ page }) => {
    const source = fixtureTheme();
    const target = `${themeName()} no/`;
    await gotoThemes(page);
    await duplicate(page, source, target);
    await expectFlashError(page, 'Name can contain only digits, Latin letters');
    expect(themeExists(target)).toBe(false);
  });

  test('THM-11 duplicate onto an existing directory is rejected', async ({ page }) => {
    const source = fixtureTheme();
    const target = fixtureTheme();
    await gotoThemes(page);
    await duplicate(page, source, target);
    await expectFlashError(page, 'Desired theme directory already exists.');
    expect(readThemeFile(target, 'pages/home.htm')).toContain(`Home of ${target}`);
  });

  test('THM-12 duplicating a theme that was removed meanwhile reports it as not found', async ({ page }) => {
    const source = fixtureTheme();
    const target = themeName();
    await gotoThemes(page);
    fs.rmSync(themePath(source), { recursive: true });
    await manage(page, source, 'Duplicate');
    // The not-found rule may fire when the dialog opens or when it is submitted.
    const form = page.locator('#themeDuplicateForm input[name="new_dir_name"]');
    const error = page.locator('.flash-message.error, .sweet-alert.visible').last();
    await expect(form.or(error).first()).toBeVisible();
    if (await form.isVisible()) {
      await form.fill(target);
      await popup(page).locator('button[type="submit"]').click();
    }
    await expect(error).toContainText(`The theme '${source}' is not found.`);
    expect(themeExists(target)).toBe(false);
  });

  test('THM-13 editing theme properties persists name, description and author', async ({ page }) => {
    const dir = fixtureTheme();
    await gotoThemes(page);
    await manage(page, dir, 'Edit properties');
    const form = page.locator('#themeFieldsForm');
    await expect(form.locator('input[name="Theme[dir_name]"]')).toHaveValue(dir);
    await expect(form.locator('input[name="Theme[dir_name]"]')).toBeDisabled();
    await expect(form.locator('input[name="Theme[name]"]')).toBeFocused();
    await form.locator('input[name="Theme[name]"]').fill(`Renamed ${dir}`);
    await form.locator('textarea[name="Theme[description]"]').fill(`Described ${dir}`);
    await form.locator('input[name="Theme[author]"]').fill('E2E Author');
    await button(page, 'Save properties').click();
    await expect(form).toBeHidden();
    await expect(card(page, dir).locator('h3')).toHaveText(`Renamed ${dir}`);
    await page.reload();
    await expect(card(page, dir).locator('h3')).toHaveText(`Renamed ${dir}`);
    await expect(card(page, dir)).toContainText(`Described ${dir}`);
    await expect(card(page, dir)).toContainText('By E2E Author');
  });

  test('THM-14 deleting an inactive theme removes its card and directory', async ({ page }) => {
    const dir = fixtureTheme();
    await gotoThemes(page);
    await manage(page, dir, 'Delete');
    await confirmDialog(page);
    await expectFlashSuccess(page, 'Theme deleted!');
    await gotoThemes(page);
    await expect(card(page, dir)).toHaveCount(0);
    expect(themeExists(dir)).toBe(false);
  });

  test('THM-15 deleting a theme that became active meanwhile is refused', async ({ page, context }) => {
    const dir = fixtureTheme();
    await gotoThemes(page); // stale list: the theme is still inactive here
    const other = await context.newPage();
    await activate(other, dir);
    try {
      await manage(page, dir, 'Delete');
      await confirmDialog(page);
      await expect(page.locator('.flash-message.error, .sweet-alert.visible').last())
        .toContainText('Cannot delete the active theme');
      expect(themeExists(dir)).toBe(true);
    } finally {
      await activate(other, 'demo');
    }
  });
});

async function exportTheme(page: Page, dir: string, uncheck: string[] = []) {
  await gotoThemes(page);
  await manage(page, dir, 'Export');
  const form = page.locator('#themeExportForm');
  await expect(form).toBeVisible();
  for (const label of uncheck) {
    await untick(form.locator(`input[name="ThemeExport[folders][]"][value="${label.toLowerCase()}"]`));
  }
  const download = page.waitForEvent('download');
  await popup(page).locator('button[type="submit"]').click();
  return download;
}

const exportFiles = {
  'assets/css/a.css': 'body{}',
  'layouts/l.htm': '==\n{% page %}',
  'partials/p.htm': '<p>p</p>',
  'content/c.htm': '<p>c</p>',
};

test.describe('Themes: export', () => {
  test('THM-16 export downloads a zip with theme.yaml and every folder', async ({ page }, testInfo) => {
    const dir = fixtureTheme(exportFiles);
    const download = await exportTheme(page, dir);
    expect(download.suggestedFilename()).toBe(`${dir}.zip`);
    const zip = testInfo.outputPath(`${dir}.zip`);
    await download.saveAs(zip);
    expect(zipEntries(zip)).toEqual(expect.arrayContaining(['theme.yaml', 'pages/home.htm', ...Object.keys(exportFiles)]));
  });

  test('THM-17 export with folders unticked leaves those folders out of the zip', async ({ page }, testInfo) => {
    const dir = fixtureTheme(exportFiles);
    const download = await exportTheme(page, dir, ['Assets', 'Content']);
    const zip = testInfo.outputPath(`${dir}.zip`);
    await download.saveAs(zip);
    const entries = zipEntries(zip);
    expect(entries).toEqual(expect.arrayContaining(['theme.yaml', 'pages/home.htm', 'layouts/l.htm', 'partials/p.htm']));
    expect(entries.filter((e) => /^(assets|content)\/./.test(e))).toEqual([]);
  });

  test('THM-18 an export link that no longer has a file reports File not found', async ({ page }) => {
    const dir = fixtureTheme();
    const download = await exportTheme(page, dir);
    const url = download.url();
    expect(url).toMatch(/cms\/themes\/download\/oc\w+\//);
    await download.path(); // first download consumes the archive
    await page.goto(url);
    await expect(page.locator('body')).toContainText('File not found');
  });
});

async function openImport(page: Page, dir: string) {
  await gotoThemes(page);
  await manage(page, dir, 'Import');
  await expect(page.locator('#themeImportForm')).toBeVisible();
}

async function attach(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }) {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#themeImportForm .upload-button').click();
  await (await chooser).setFiles(file);
}

const submitImport = (page: Page) => popup(page).locator('.modal-footer button[type="submit"]').click();

const importArchive = (workDir: string) => makeZip(workDir, {
  'pages/home.htm': homePage('Imported heading'),
  'partials/new.htm': '<p>imported partial</p>',
  'content/new.htm': '<p>imported content</p>',
});

test.describe('Themes: import', () => {
  async function runImport(page: Page, dir: string, zip: string, before?: () => Promise<void>) {
    await openImport(page, dir);
    await attach(page, zip);
    await expect(page.locator('#themeImportForm .upload-object.is-success')).toBeVisible();
    await before?.();
    await submitImport(page);
    await expectFlashSuccess(page, 'Theme imported!');
  }

  test('THM-19 import with overwrite replaces existing files and adds new ones', async ({ page }, testInfo) => {
    const dir = fixtureTheme();
    fs.mkdirSync(testInfo.outputDir, { recursive: true });
    await runImport(page, dir, importArchive(testInfo.outputDir));
    expect(readThemeFile(dir, 'pages/home.htm')).toContain('Imported heading');
    expect(readThemeFile(dir, 'partials/new.htm')).toContain('imported partial');
    expect(readThemeFile(dir, 'content/new.htm')).toContain('imported content');
  });

  test('THM-20 import without overwrite keeps existing files and only adds new ones', async ({ page }, testInfo) => {
    const dir = fixtureTheme();
    fs.mkdirSync(testInfo.outputDir, { recursive: true });
    await runImport(page, dir, importArchive(testInfo.outputDir), async () => {
      await untick(page.locator('#themeImportForm input[type="checkbox"][name="ThemeImport[overwrite]"]'));
    });
    expect(readThemeFile(dir, 'pages/home.htm')).toContain(`Home of ${dir}`);
    expect(readThemeFile(dir, 'partials/new.htm')).toContain('imported partial');
  });

  test('THM-21 import skips folders that were unticked', async ({ page }, testInfo) => {
    const dir = fixtureTheme();
    fs.mkdirSync(testInfo.outputDir, { recursive: true });
    await runImport(page, dir, importArchive(testInfo.outputDir), async () => {
      await untick(page.locator('#themeImportForm input[name="ThemeImport[folders][]"][value="content"]'));
    });
    expect(readThemeFile(dir, 'partials/new.htm')).toContain('imported partial');
    expect(fs.existsSync(themePath(dir, 'content/new.htm'))).toBe(false);
  });

  test('THM-22 import without an attached file is rejected', async ({ page }) => {
    const dir = fixtureTheme();
    await openImport(page, dir);
    await submitImport(page);
    await expect(page.locator('.flash-message.error, .sweet-alert.visible').last())
      .toContainText('There is no file attached to import!');
    expect(readThemeFile(dir, 'pages/home.htm')).toContain(`Home of ${dir}`);
  });

  test('THM-23 import rejects a file that is not a zip', async ({ page }) => {
    const dir = fixtureTheme();
    await openImport(page, dir);
    await attach(page, { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('plain text') });
    await expect(page.locator('#themeImportForm .upload-object.is-success')).toHaveCount(0);
    await submitImport(page);
    await expect(page.locator('.flash-message.error, .sweet-alert.visible').last())
      .toContainText(/no file attached|not supported|type/i);
    expect(readThemeFile(dir, 'pages/home.htm')).toContain(`Home of ${dir}`);
  });

  test('THM-24 import of a corrupt zip archive reports an error, not success', async ({ page }) => {
    const dir = fixtureTheme();
    await openImport(page, dir);
    await attach(page, { name: 'broken.zip', mimeType: 'application/zip', buffer: Buffer.from('this is not an archive') });
    await expect(page.locator('#themeImportForm .upload-object.is-success')).toBeVisible();
    const response = page.waitForResponse((r) => r.request().headers()['x-winter-request-handler'] === 'onImport');
    await submitImport(page);
    const res = await response;
    expect(readThemeFile(dir, 'pages/home.htm')).toContain(`Home of ${dir}`);
    expect(res.ok(), `onImport answered ${res.status()}: ${(await res.text().catch(() => '')).slice(0, 200)}`).toBe(false);
  });
});

async function themeOptions(page: Page, dir: string) {
  await page.goto(`/backend/cms/themeoptions/update/${dir}`);
}

const optionsTheme = () => {
  const dir = fixtureTheme({
    'pages/home.htm': 'title = "Home"\nurl = "/"\n==\n<h1>{{ this.theme.tagline }}</h1>\n',
  });
  fs.writeFileSync(themePath(dir, 'theme.yaml'),
    `name: ${dir}\nform:\n    fields:\n        tagline:\n            label: Tagline\n            type: text\n            default: Default tagline\n`);
  return dir;
};

test.describe('Theme options', () => {
  test.afterEach(async ({ page }) => activate(page, 'demo'));

  test('THO-01 a theme without form fields has no options and no Customize button', async ({ page }) => {
    await gotoThemes(page);
    await expect(card(page, 'demo').getByRole('link', { name: /Customize/ })).toHaveCount(0);
    await themeOptions(page, 'demo');
    await expect(page.locator('body')).toContainText('There are no theme options available to customize.');
  });

  test('THO-02 Customize is offered for the active theme and disabled for an inactive one', async ({ page }) => {
    const dir = optionsTheme();
    await gotoThemes(page);
    const link = card(page, dir).locator('a', { hasText: 'Customize' });
    await expect(link).toHaveClass(/\bdisabled\b/);
    await activate(page, dir);
    await expect(link).not.toHaveClass(/\bdisabled\b/);
    await link.click();
    await expect(page.locator('input[name="ThemeData[tagline]"]')).toHaveValue('Default tagline');
  });

  test('THO-03 saved theme options persist and appear on the public page', async ({ page, browser }) => {
    const dir = optionsTheme();
    await activate(page, dir);
    await themeOptions(page, dir);
    await page.locator('input[name="ThemeData[tagline]"]').fill(`Saved ${dir}`);
    await button(page, 'Save').click();
    await expectFlashSuccess(page);
    await page.reload();
    await expect(page.locator('input[name="ThemeData[tagline]"]')).toHaveValue(`Saved ${dir}`);
    await asVisitor(browser, async (visitor) => {
      await visitor.goto('/');
      await expect(visitor.locator('h1')).toHaveText(`Saved ${dir}`);
    });
  });

  test('THO-04 Save and close stores the options and returns to the theme list', async ({ page }) => {
    const dir = optionsTheme();
    await themeOptions(page, dir);
    await page.locator('input[name="ThemeData[tagline]"]').fill(`Closed ${dir}`);
    await button(page, 'Save and close').click();
    await expect(page).toHaveURL(/\/backend\/cms\/themes$/);
    await themeOptions(page, dir);
    await expect(page.locator('input[name="ThemeData[tagline]"]')).toHaveValue(`Closed ${dir}`);
  });

  test('THO-05 reset to default discards saved theme options', async ({ page }) => {
    const dir = optionsTheme();
    await themeOptions(page, dir);
    const field = page.locator('input[name="ThemeData[tagline]"]');
    await field.fill('To be discarded');
    await button(page, 'Save').click();
    await expectFlashSuccess(page);
    await page.reload();
    await expect(field).toHaveValue('To be discarded');
    await button(page, 'Reset to default').click();
    await confirmDialog(page);
    await expect(field).toHaveValue('Default tagline');
    await page.reload();
    await expect(field).toHaveValue('Default tagline');
  });
});

const maintenanceBox = (page: Page) =>
  page.locator('input[type="checkbox"][name="MaintenanceSetting[is_enabled]"]');

async function setMaintenance(page: Page, enabled: boolean, opts: { cmsPage?: string; allowIp?: string } = {}) {
  await page.goto(MAINTENANCE_URL);
  const box = maintenanceBox(page);
  await expect(box).toBeAttached();
  if ((await box.isChecked()) !== enabled) await page.getByText('Enable maintenance mode', { exact: true }).click();
  await expect(box).toBeChecked({ checked: enabled });
  if (opts.cmsPage) await page.locator('select[name="MaintenanceSetting[cms_page]"]').selectOption(opts.cmsPage);
  if (opts.allowIp) {
    await page.getByText('Add an IP Address', { exact: true }).click();
    await page.locator('input[name$="[ip]"]').last().fill(opts.allowIp);
  }
  await button(page, 'Save').click();
  await expectFlashSuccess(page);
}

/** Remove any allowed IPs and switch maintenance off, so cases stay independent. */
async function resetMaintenance(page: Page) {
  await page.goto(MAINTENANCE_URL);
  const reset = page.waitForResponse((r) => r.request().headers()['x-winter-request-handler'] === 'onResetDefault');
  await button(page, 'Reset to default').click();
  await confirmDialog(page);
  expect((await reset).ok()).toBe(true);
  await page.goto(MAINTENANCE_URL);
  await expect(maintenanceBox(page)).not.toBeChecked();
}

test.describe('Maintenance mode', () => {
  test.afterEach(async ({ page }) => {
    await activate(page, 'demo');
    await resetMaintenance(page);
  });

  test('MNT-01 enabled maintenance mode shows the chosen page to visitors while the backend keeps working', async ({ page, browser }) => {
    await setMaintenance(page, true, { cmsPage: 'error.htm' });
    await page.reload();
    await expect(maintenanceBox(page)).toBeChecked();
    await expect(page.locator('select[name="MaintenanceSetting[cms_page]"]')).toHaveValue('error.htm');
    await asVisitor(browser, async (visitor) => {
      for (const url of ['/', '/demo/ajax']) {
        const res = await visitor.goto(url);
        expect(res?.status(), url).toBe(503);
        await expect(visitor.locator('h1'), url).toHaveText('Error');
      }
    });
    await page.goto('/backend/cms/themes');
    await expect(card(page, 'demo')).toBeVisible();
  });

  test('MNT-02 a signed-in backend user still sees the normal site during maintenance', async ({ page }) => {
    await setMaintenance(page, true, { cmsPage: 'error.htm' });
    const res = await page.goto('/');
    expect(res?.status()).toBe(200);
    await expect(page).toHaveTitle('Winter CMS - Demonstration');
  });

  test('MNT-03 disabling maintenance mode restores the public site', async ({ page, browser }) => {
    await setMaintenance(page, true, { cmsPage: 'error.htm' });
    await asVisitor(browser, async (visitor) => expect((await visitor.goto('/'))?.status()).toBe(503));
    await setMaintenance(page, false);
    await asVisitor(browser, async (visitor) => {
      const res = await visitor.goto('/');
      expect(res?.status()).toBe(200);
      await expect(visitor).toHaveTitle('Winter CMS - Demonstration');
    });
  });

  test('MNT-04 a visitor from an allowed IP address sees the normal site', async ({ page, browser }) => {
    await setMaintenance(page, true, { cmsPage: 'error.htm', allowIp: '127.0.0.1' });
    await asVisitor(browser, async (visitor) => {
      const res = await visitor.goto('/');
      expect(res?.status()).toBe(200);
      await expect(visitor).toHaveTitle('Winter CMS - Demonstration');
    });
  });

  test('MNT-05 an allowed IP list that does not match the visitor still shows maintenance', async ({ page, browser }) => {
    await setMaintenance(page, true, { cmsPage: 'error.htm', allowIp: '203.0.113.7' });
    await asVisitor(browser, async (visitor) => expect((await visitor.goto('/'))?.status()).toBe(503));
  });

  test('MNT-06 maintenance mode does not carry over to a theme without its own maintenance page', async ({ page, browser }) => {
    const dir = fixtureTheme();
    await setMaintenance(page, true, { cmsPage: 'error.htm' });
    await activate(page, dir);
    await asVisitor(browser, async (visitor) => {
      const res = await visitor.goto('/');
      expect(res?.status()).toBe(200);
      await expect(visitor.locator('h1')).toHaveText(`Home of ${dir}`);
    });
    await page.goto(MAINTENANCE_URL);
    await expect(maintenanceBox(page)).not.toBeChecked();
    await activate(page, 'demo');
    await asVisitor(browser, async (visitor) => expect((await visitor.goto('/'))?.status()).toBe(503));
  });
});
