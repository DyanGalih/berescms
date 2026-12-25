import { expect, type Browser, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { srcRoot, uid } from './env';
import { button } from './backend';

export const anonymousState = { cookies: [], origins: [] };

const created = new Set<string>();

/** A new `e2e-<uid>` theme directory name, remembered for cleanup. */
export function themeName(): string {
  return track(`e2e-${uid('t')}`);
}

export function track(dir: string): string {
  if (!dir.startsWith('e2e-')) throw new Error(`refusing to track non-e2e theme ${dir}`);
  created.add(dir);
  return dir;
}

export const themePath = (dir: string, ...rest: string[]) => path.join(srcRoot, 'themes', dir, ...rest);
export const themeExists = (dir: string) => fs.existsSync(themePath(dir));
export const readThemeFile = (dir: string, file: string) => fs.readFileSync(themePath(dir, file), 'utf8');

export function removeCreatedThemes() {
  for (const dir of created) fs.rmSync(themePath(dir), { recursive: true, force: true });
  created.clear();
}

export const homePage = (heading: string) => `title = "Home"\nurl = "/"\n==\n<h1>${heading}</h1>\n`;

/** Precondition fixture: a minimal theme written straight to disk. */
export function fixtureTheme(files: Record<string, string> = {}): string {
  const dir = themeName();
  const all: Record<string, string> = { 'theme.yaml': `name: ${dir}\n`, 'pages/home.htm': homePage(`Home of ${dir}`), ...files };
  for (const [file, content] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(themePath(dir, file)), { recursive: true });
    fs.writeFileSync(themePath(dir, file), content);
  }
  return dir;
}

export function makeZip(workDir: string, files: Record<string, string>): string {
  const src = path.join(workDir, uid('zipsrc'));
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(src, file)), { recursive: true });
    fs.writeFileSync(path.join(src, file), content);
  }
  const zip = `${src}.zip`;
  execFileSync('zip', ['-qr', zip, '.'], { cwd: src });
  return zip;
}

export const zipEntries = (zip: string) => execFileSync('unzip', ['-Z1', zip]).toString().split('\n').filter(Boolean);

export const card = (page: Page, dir: string) => page.locator(`[id="themeListItem-${dir}"]`);
export const popup = (page: Page) => page.locator('.control-popup.modal.in, .control-popup.modal.show').last();

/** A Winter checkbox hides its input, so it is toggled through the label next to it. */
export async function untick(box: Locator) {
  await expect(box).toBeChecked();
  await box.locator('xpath=following-sibling::label[1]').click();
  await expect(box).not.toBeChecked();
}

export async function gotoThemes(page: Page) {
  await page.goto('/backend/cms/themes');
  await expect(card(page, 'demo')).toBeVisible();
}

/** Manage dropdown of one theme card, then one of its entries. */
export async function manage(page: Page, dir: string, action: 'Edit properties' | 'Duplicate' | 'Import' | 'Export' | 'Delete') {
  await card(page, dir).locator('button[data-toggle="dropdown"]').click();
  await page.locator('.dropdown-menu:visible a[role="menuitem"]').filter({ hasText: action }).click();
}

export async function activate(page: Page, dir: string) {
  await gotoThemes(page);
  const btn = card(page, dir).locator('button[data-request="onSetActiveTheme"]');
  if (await btn.count()) await btn.click();
  await expect(card(page, dir)).toHaveClass(/\bactive\b/);
}

/** Run a check as a signed-out visitor. */
export async function asVisitor<T>(browser: Browser, fn: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ storageState: anonymousState });
  try {
    return await fn(await context.newPage());
  } finally {
    await context.close();
  }
}

export async function openCreateForm(page: Page) {
  await gotoThemes(page);
  await page.locator('a.create-new-theme').click();
  // The popup script moves focus to the first input after a delay; typing earlier lands in the wrong field.
  await expect(page.locator('#themeCreateForm input[name="Theme[name]"]')).toBeFocused();
}

export async function submitCreate(page: Page, data: { name: string; dir: string; scaffold: 'empty' | 'less'; description?: string }) {
  const form = page.locator('#themeCreateForm');
  await form.locator('input[name="Theme[name]"]').fill(data.name);
  await form.locator('input[name="Theme[dir_name]"]').fill(data.dir);
  await form.locator(`[data-control="balloon-selector"] li[data-value="${data.scaffold}"]`).click();
  if (data.description !== undefined) await form.locator('textarea[name="Theme[description]"]').fill(data.description);
  await button(page, 'Create').click();
}
