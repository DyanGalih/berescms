import { expect, type Locator, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { srcRoot } from './env';

export const mediaRoot = path.join(srcRoot, 'storage/app/media');
export const disk = (mediaPath: string) => path.join(mediaRoot, mediaPath);
export const onDisk = (mediaPath: string) => fs.existsSync(disk(mediaPath));

/** Create a precondition file (parents included) directly in the library. */
export function seed(mediaPath: string, content: Buffer | string = 'e2e') {
  fs.mkdirSync(path.dirname(disk(mediaPath)), { recursive: true });
  fs.writeFileSync(disk(mediaPath), content);
}

/** A valid solid-colour RGB PNG. */
export function png(width: number, height: number): Buffer {
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const byte of buf) {
      c ^= byte;
      for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc(body));
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.alloc(1 + width * 3, 0x66);
  row[0] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(height).fill(row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export const manager = (page: Page) => page.locator('[data-control="media-manager"]');
export const list = (page: Page) => manager(page).locator('[data-control="item-list"]');
export const item = (page: Page, mediaPath: string) => list(page).locator(`[data-type="media-item"][data-path="${mediaPath}"]`);
export const command = (page: Page, name: string) => manager(page).locator(`[data-command="${name}"]`);
export const currentFolder = (page: Page) => manager(page).locator('input[data-type="current-folder"]');
export const sidebar = (page: Page) => manager(page).locator('[data-control="preview-sidebar"]');
export const label = (page: Page, name: string) => sidebar(page).locator(`[data-label="${name}"]`);
export const search = (page: Page) => manager(page).locator('input[data-control="search"]');

/** Listed paths under `folder`, in displayed order ("go up" excluded). */
export const listed = (page: Page) =>
  list(page)
    .locator('[data-type="media-item"]:not([data-root])')
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-title')));

export async function enterFolder(page: Page, mediaPath: string) {
  await item(page, mediaPath).dblclick();
  await expect(currentFolder(page)).toHaveValue(mediaPath);
}

/**
 * Open the media manager inside `folder`. The current folder, filter and search live in the server
 * session shared by all cases, so they are reset through the UI first.
 */
export async function openFolder(page: Page, folder: string, url = '/backend/backend/media') {
  await page.goto(url);
  await manager(page).locator('ul.tree-path li.root a').click();
  await expect(currentFolder(page)).toHaveValue('/');
  const all = manager(page).locator('[data-command="set-filter"][data-filter="all"]');
  await all.click();
  await expect(all.locator('..')).toHaveClass(/active/);
  const segments = folder.split('/').filter(Boolean);
  for (let i = 0; i < segments.length; i++) {
    await enterFolder(page, '/' + segments.slice(0, i + 1).join('/'));
  }
}

/** Winter backend shows AJAX errors and JS alerts of the widget in a sweet-alert. */
export async function expectAlert(page: Page, text: string | RegExp) {
  const alert = page.locator('.sweet-alert.visible');
  await expect(alert).toContainText(text);
  await alert.locator('button.confirm').click();
  await expect(alert).toHaveCount(0);
}

export async function upload(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  const chooser = page.waitForEvent('filechooser');
  await manager(page).locator('button[data-control="upload"]').click();
  await (await chooser).setFiles(files);
}

export async function openRename(page: Page, target: Locator) {
  await target.hover();
  await target.locator('[data-rename]').click();
  const form = page.locator('#media-rename-popup-form');
  await expect(form.locator('input[name=name]')).toBeFocused();
  return form;
}
