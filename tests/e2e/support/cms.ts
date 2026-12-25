import { expect, type Page, type Locator, type Response } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { srcRoot, uid } from './env';

export type Section = 'pages' | 'partials' | 'layouts' | 'content' | 'assets' | 'components';

/** A disposable copy of themes/demo; the demo theme itself is only ever read. */
export class DisposableTheme {
  readonly dir = `e2e-cms-${uid('')}`;
  readonly root = path.join(srcRoot, 'themes', this.dir);

  create() {
    fs.cpSync(path.join(srcRoot, 'themes/demo'), this.root, { recursive: true });
  }

  remove() {
    if (path.basename(this.root).startsWith('e2e-cms-')) fs.rmSync(this.root, { recursive: true, force: true });
  }

  path = (rel: string) => path.join(this.root, rel);
  exists = (rel: string) => fs.existsSync(this.path(rel));
  read = (rel: string) => fs.readFileSync(this.path(rel), 'utf8');

  write(rel: string, content: string) {
    fs.mkdirSync(path.dirname(this.path(rel)), { recursive: true });
    fs.writeFileSync(this.path(rel), content);
  }

  writePage(name: string, url: string, markup: string, extra: { title?: string; layout?: string } = {}) {
    const layout = extra.layout ? `layout = "${extra.layout}"\n` : '';
    this.write(`pages/${name}.htm`, `title = "${extra.title ?? name}"\nurl = "${url}"\n${layout}==\n${markup}\n`);
  }

  /** Change a file behind the editor's back, with an mtime that certainly differs from the one it loaded. */
  changeOnDisk(rel: string, content: string) {
    const before = fs.statSync(this.path(rel)).mtimeMs;
    fs.writeFileSync(this.path(rel), content);
    const later = new Date(before + 60_000);
    fs.utimesSync(this.path(rel), later, later);
  }
}

export async function activateTheme(page: Page, dir: string) {
  await page.goto('/backend/cms/themes');
  const item = page.locator(`#themeListItem-${dir}`);
  const activate = item.locator('button[data-request="onSetActiveTheme"]');
  if (await activate.count()) await activate.click();
  await expect(item).toHaveClass(/\bactive\b/);
}

export const panel = (page: Page, section: Section) => page.locator(`#cms-side-panel form[data-content-id="${section}"]`);
export const pane = (page: Page) => page.locator('#cms-master-tabs > .tab-content > .tab-pane.active');
export const listItem = (page: Page, section: Section, file: string) =>
  panel(page, section).locator(`li[data-item-path="${file}"]`);

export async function showSection(page: Page, section: Section) {
  await page.locator(`#layout-sidenav li[data-menu-item="${section}"] > a`).click();
  await expect(panel(page, section)).toBeVisible();
}

export async function openEditor(page: Page, section: Section) {
  await page.goto('/backend/cms');
  await showSection(page, section);
}

export async function openTemplate(page: Page, section: Section, file: string) {
  await listItem(page, section, file).locator('> a').click();
  await expect(pane(page).locator('input[name=templatePath]')).toHaveValue(file);
}

export async function newTemplate(page: Page, section: Section) {
  if (section === 'assets') {
    await panel(page, section).locator('[data-control="create-asset"]').click();
    await page.locator('a[data-control="create-template"]:visible').click();
  }
  else {
    await panel(page, section).locator('button[data-control="create-template"]').click();
  }
  await expect(pane(page).locator('input[name=templatePath]')).toHaveValue('');
}

type CodeField = 'markup' | 'code' | 'content';

const editor = (page: Page, field: CodeField): Locator =>
  pane(page).locator(`[data-field-name="${field}"] [data-control="codeeditor"]`);

export async function setCode(page: Page, value: string, field: CodeField = 'markup') {
  const el = editor(page, field);
  await expect(el.locator('.monaco-editor[data-uri]')).toBeAttached();
  await el.evaluate((node, v) => (window as any).Snowboard['backend.ui.widgetHandler']().getWidget(node).setValue(v), value);
}

export async function getCode(page: Page, field: CodeField = 'markup'): Promise<string> {
  const el = editor(page, field);
  await expect(el.locator('.monaco-editor[data-uri]')).toBeAttached();
  return el.evaluate((node) => (window as any).Snowboard['backend.ui.widgetHandler']().getWidget(node).getValue());
}

export const handlerResponse = (page: Page, handler: string): Promise<Response> =>
  page.waitForResponse((r) => r.request().headers()['x-winter-request-handler'] === handler);

export async function clickSave(page: Page): Promise<Response> {
  const response = handlerResponse(page, 'onSave');
  await pane(page).locator('a.save').click();
  return response;
}

/** Save and prove the server accepted it. */
export async function save(page: Page) {
  expect((await clickSave(page)).status()).toBe(200);
  await expect(page.locator('.flash-message.success').last()).toContainText('Template saved');
}

/** AJAX exceptions surface either as an error flash or as an alert box. */
export const errorBox = (page: Page) => page.locator('.flash-message.error, .sweet-alert.visible').last();

export async function expectSaveRejected(page: Page, message: string | RegExp) {
  expect((await clickSave(page)).status()).toBeGreaterThanOrEqual(400);
  await expect(errorBox(page)).toContainText(message);
}
