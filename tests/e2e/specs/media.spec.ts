import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import { uid } from '../support/env';
import { confirmDialog } from '../support/backend';
import {
  command, currentFolder, disk, enterFolder, expectAlert, item, label, list, listed, manager, onDisk,
  openFolder, openRename, png, search, seed, sidebar, upload,
} from '../support/media';

const root = `/${uid('e2e-')}`;
const txt = (name: string, body = 'hello') => ({ name, mimeType: 'text/plain', buffer: Buffer.from(body) });
const INVALID_NAME = 'Name can contain only digits, Latin letters, spaces and the following symbols: ._-';

test.beforeAll(() => {
  fs.mkdirSync(disk(root), { recursive: true });
});

test.afterAll(() => {
  fs.rmSync(disk(root), { recursive: true, force: true });
});

/** Each case works in its own subfolder. */
function folder(name: string) {
  const path = `${root}/${name}`;
  fs.rmSync(disk(path), { recursive: true, force: true });
  fs.mkdirSync(disk(path), { recursive: true });
  return path;
}

async function createFolder(page: Page, name: string) {
  await command(page, 'create-folder').click();
  const popup = page.locator('.control-popup.in, .control-popup').filter({ hasText: 'New folder' });
  // The widget focuses the field once it has bound the popup's submit handler.
  await expect(popup.locator('input[name=name]')).toBeFocused();
  await popup.locator('input[name=name]').fill(name);
  await popup.locator('button[type=submit]').click();
  return popup;
}

async function openMove(page: Page) {
  await command(page, 'move').click();
  const popup = page.locator('.control-popup').filter({ hasText: 'Move files or folders' });
  await expect(popup.locator('button[type=submit]')).toBeVisible();
  // The widget binds the submit handler only when the popup has finished opening; submitting
  // earlier than that would post the page form natively.
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.control-popup, .control-popup *')].some((el) =>
      (window as any).jQuery._data(el, 'events')?.submit?.some((h: any) => h.namespace === 'media'),
    ),
  );
  return popup;
}

test.describe('Media manager', () => {
  test('MED-01 the media page shows the library with its toolbar and folders', async ({ page }) => {
    const dir = folder('load');
    seed(`${dir}/a.txt`);
    await openFolder(page, '/');
    await expect(page).toHaveTitle(/Media/);
    await expect(item(page, root)).toBeVisible();
    await expect(manager(page).locator('button[data-control="upload"]')).toBeVisible();
    await expect(command(page, 'create-folder')).toBeVisible();
    await openFolder(page, dir);
    await expect(item(page, `${dir}/a.txt`)).toContainText('a.txt');
  });

  test('MED-02 a new folder is created and persists after reload', async ({ page }) => {
    const dir = folder('create');
    await openFolder(page, dir);
    const popup = await createFolder(page, 'New Folder_1.x');
    await expect(popup).toBeHidden();
    await expect(item(page, `${dir}/New Folder_1.x`)).toBeVisible();
    await page.reload();
    await expect(item(page, `${dir}/New Folder_1.x`)).toBeVisible();
    expect(fs.statSync(disk(`${dir}/New Folder_1.x`)).isDirectory()).toBe(true);
  });

  test('MED-03 empty, illegal and dot-dot folder names are rejected', async ({ page }) => {
    const dir = folder('badname');
    await openFolder(page, dir);
    await createFolder(page, '   ');
    await expectAlert(page, 'The name cannot be empty');
    const popup = page.locator('.control-popup').filter({ hasText: 'New folder' });
    for (const name of ['bad#name', 'a..b', 'a/b']) {
      await popup.locator('input[name=name]').fill(name);
      await popup.locator('button[type=submit]').click();
      await expectAlert(page, INVALID_NAME);
    }
    expect(fs.readdirSync(disk(dir))).toEqual([]);
  });

  test('MED-04 a folder name that already exists is rejected', async ({ page }) => {
    const dir = folder('dupe');
    seed(`${dir}/taken/keep.txt`);
    await openFolder(page, dir);
    await createFolder(page, 'taken');
    await expectAlert(page, 'A folder or file with the specified name already exists.');
    expect(fs.readdirSync(disk(dir))).toEqual(['taken']);
    expect(onDisk(`${dir}/taken/keep.txt`)).toBe(true);
  });

  test('MED-05 uploaded image and text files appear and are served', async ({ page, request }) => {
    const dir = folder('upload');
    await openFolder(page, dir);
    const image = png(40, 30);
    await upload(page, [{ name: 'pic.png', mimeType: 'image/png', buffer: image }, txt('note.txt', 'uploaded body')]);
    await expect(manager(page).locator('[data-label="file-number-and-progress"]')).toHaveText('Upload complete');
    await expect(item(page, `${dir}/pic.png`)).toBeVisible();
    await expect(item(page, `${dir}/note.txt`)).toBeVisible();
    await command(page, 'close-uploader').click();
    await page.reload();
    const url = await item(page, `${dir}/note.txt`).getAttribute('data-public-url');
    expect(await (await request.get(url!)).text()).toBe('uploaded body');
    expect(fs.readFileSync(disk(`${dir}/pic.png`)).equals(image)).toBe(true);
  });

  test('MED-06 upload lower-cases the extension and cleans unsupported characters from the name', async ({ page }) => {
    const dir = folder('clean');
    await openFolder(page, dir);
    await upload(page, [txt('Upper.TXT'), txt('My Report (final)!.txt')]);
    await expect(item(page, `${dir}/Upper.txt`)).toBeVisible();
    await expect(item(page, `${dir}/my-report-final.txt`)).toBeVisible();
    expect(fs.readdirSync(disk(dir)).sort()).toEqual(['Upper.txt', 'my-report-final.txt']);
  });

  test('MED-07 upload of a file type outside the allowed list is rejected', async ({ page }) => {
    const dir = folder('blocked');
    await openFolder(page, dir);
    await upload(page, [txt('thing.xyz')]);
    await expectAlert(page, 'The file type used is blocked for security reasons.');
    await expect(manager(page).locator('[data-label="file-number-and-progress"]')).toHaveText('Upload failed');
    await expect(item(page, `${dir}/thing.xyz`)).toHaveCount(0);
    expect(fs.readdirSync(disk(dir))).toEqual([]);
  });

  test('MED-08 navigation into folders, go up and breadcrumb', async ({ page }) => {
    const dir = folder('nav');
    seed(`${dir}/one/two/deep.txt`);
    await openFolder(page, dir);
    await enterFolder(page, `${dir}/one`);
    await enterFolder(page, `${dir}/one/two`);
    await expect(item(page, `${dir}/one/two/deep.txt`)).toBeVisible();
    await list(page).locator('[data-root]').dblclick();
    await expect(currentFolder(page)).toHaveValue(`${dir}/one`);
    await page.reload();
    await expect(currentFolder(page)).toHaveValue(`${dir}/one`);
    await manager(page).locator(`ul.tree-path a[data-path="${dir}"]`).click();
    await expect(currentFolder(page)).toHaveValue(dir);
    await expect(item(page, `${dir}/one`)).toBeVisible();
  });

  test('MED-09 a file and a folder are renamed with their contents', async ({ page }) => {
    const dir = folder('rename');
    seed(`${dir}/old.txt`, 'body');
    seed(`${dir}/olddir/inner.txt`);
    await openFolder(page, dir);
    let form = await openRename(page, item(page, `${dir}/old.txt`));
    await form.locator('input[name=name]').fill('new.txt');
    await form.locator('button[type=submit]').click();
    await expect(item(page, `${dir}/new.txt`)).toBeVisible();
    await expect(item(page, `${dir}/old.txt`)).toHaveCount(0);
    form = await openRename(page, item(page, `${dir}/olddir`));
    await form.locator('input[name=name]').fill('newdir');
    await form.locator('button[type=submit]').click();
    await expect(item(page, `${dir}/newdir`)).toBeVisible();
    await expect(item(page, `${dir}/olddir`)).toHaveCount(0);
    expect(fs.readFileSync(disk(`${dir}/new.txt`), 'utf8')).toBe('body');
    expect(onDisk(`${dir}/newdir/inner.txt`)).toBe(true);
  });

  test('MED-10 invalid, blocked-type, empty and unchanged new names are rejected', async ({ page }) => {
    const dir = folder('badrename');
    seed(`${dir}/keep.txt`);
    await openFolder(page, dir);
    const form = await openRename(page, item(page, `${dir}/keep.txt`));
    const name = form.locator('input[name=name]');
    for (const [value, message] of [
      ['bad#.txt', INVALID_NAME],
      ['keep.xyz', 'The file type used is blocked for security reasons.'],
    ]) {
      await name.fill(value);
      await form.locator('button[type=submit]').click();
      await expectAlert(page, message);
    }
    for (const value of ['keep.txt', '  ']) {
      await name.fill(value);
      const dialog = page.waitForEvent('dialog');
      const submit = form.locator('button[type=submit]').click();
      const native = await dialog;
      expect(native.message()).toBe('Please enter a new name');
      await native.accept();
      await submit;
    }
    expect(fs.readdirSync(disk(dir))).toEqual(['keep.txt']);
  });

  test('MED-11 selected files and folders are moved to another folder', async ({ page }) => {
    const dir = folder('move');
    seed(`${dir}/dest/.keep`);
    seed(`${dir}/bundle/inner.txt`);
    seed(`${dir}/file.txt`, 'moved');
    await openFolder(page, dir);
    await item(page, `${dir}/file.txt`).click();
    await item(page, `${dir}/bundle`).click({ modifiers: ['Shift'] });
    const popup = await openMove(page);
    // A folder being moved is not offered as its own destination.
    await expect(popup.locator(`select[name=dest] option[value="${dir}/bundle"]`)).toHaveCount(0);
    await popup.locator('select[name=dest]').selectOption(`${dir}/dest`);
    await popup.locator('button[type=submit]').click();
    await expect(item(page, `${dir}/file.txt`)).toHaveCount(0);
    await expect(item(page, `${dir}/bundle`)).toHaveCount(0);
    await enterFolder(page, `${dir}/dest`);
    await expect(item(page, `${dir}/dest/file.txt`)).toBeVisible();
    await expect(item(page, `${dir}/dest/bundle`)).toBeVisible();
    expect(fs.readFileSync(disk(`${dir}/dest/file.txt`), 'utf8')).toBe('moved');
    expect(onDisk(`${dir}/dest/bundle/inner.txt`)).toBe(true);
  });

  test('MED-12 move needs a selection, a destination and a different folder', async ({ page }) => {
    const dir = folder('badmove');
    seed(`${dir}/stay.txt`);
    await openFolder(page, dir);
    await page.reload(); // a freshly loaded page has nothing selected
    await command(page, 'move').click();
    await expectAlert(page, 'Please select items to move.');
    await item(page, `${dir}/stay.txt`).click();
    const popup = await openMove(page);
    await popup.locator('button[type=submit]').click();
    await expectAlert(page, 'Please select a destination folder.');
    await popup.locator('select[name=dest]').selectOption(dir);
    await popup.locator('button[type=submit]').click();
    await expectAlert(page, 'Please select another destination folder.');
    expect(onDisk(`${dir}/stay.txt`)).toBe(true);
  });

  test('MED-13 selected files and a folder are deleted after confirmation', async ({ page }) => {
    const dir = folder('delete');
    seed(`${dir}/a.txt`);
    seed(`${dir}/b.txt`);
    seed(`${dir}/sub/c.txt`);
    seed(`${dir}/survivor.txt`);
    await openFolder(page, dir);
    await item(page, `${dir}/a.txt`).click();
    await item(page, `${dir}/b.txt`).click({ modifiers: ['Shift'] });
    await item(page, `${dir}/sub`).click({ modifiers: ['Shift'] });
    await command(page, 'delete').click();
    await expect(page.locator('.sweet-alert.visible')).toContainText('Delete the selected item(s)?');
    await confirmDialog(page);
    await expect(item(page, `${dir}/a.txt`)).toHaveCount(0);
    await expect(item(page, `${dir}/sub`)).toHaveCount(0);
    await page.reload();
    await expect(item(page, `${dir}/survivor.txt`)).toBeVisible();
    expect(fs.readdirSync(disk(dir))).toEqual(['survivor.txt']);
  });

  test('MED-14 delete needs a selection, is cancellable and is disabled on "go up"', async ({ page }) => {
    const dir = folder('nodelete');
    seed(`${dir}/stay.txt`);
    await openFolder(page, dir);
    await page.reload();
    await command(page, 'delete').click();
    await expectAlert(page, 'Please select items to delete.');
    await item(page, `${dir}/stay.txt`).click();
    await command(page, 'delete').click();
    await page.locator('.sweet-alert.visible button.cancel').click();
    await expect(page.locator('.sweet-alert.visible')).toHaveCount(0);
    await expect(item(page, `${dir}/stay.txt`)).toBeVisible();
    await list(page).locator('[data-root]').click();
    await expect(command(page, 'delete')).toBeDisabled();
    await expect(command(page, 'move')).toBeDisabled();
    expect(onDisk(`${dir}/stay.txt`)).toBe(true);
  });

  test('MED-15 search finds files in subfolders, links to their folder and reports no matches', async ({ page }) => {
    const dir = folder('search');
    const key = uid('needle');
    seed(`${dir}/x/y/${key}-report.txt`);
    seed(`${dir}/${key}-other.txt`);
    seed(`${dir}/unrelated.txt`);
    await openFolder(page, dir);
    await search(page).fill(key);
    await expect(item(page, `${dir}/x/y/${key}-report.txt`)).toBeVisible();
    await expect(item(page, `${dir}/${key}-other.txt`)).toBeVisible();
    await expect(item(page, `${dir}/unrelated.txt`)).toHaveCount(0);
    await search(page).fill(`${key} report`);
    await expect(item(page, `${dir}/${key}-other.txt`)).toHaveCount(0);
    await item(page, `${dir}/x/y/${key}-report.txt`).click();
    await label(page, 'folder').click();
    await expect(currentFolder(page)).toHaveValue(`${dir}/x/y`);
    await expect(search(page)).toHaveValue('');
    await search(page).fill(`${key}-absent`);
    await expect(list(page)).toContainText('No files found by your request.');
  });

  test('MED-16 display filters limit files by type', async ({ page }) => {
    const dir = folder('filter');
    seed(`${dir}/i.png`, png(5, 5));
    seed(`${dir}/d.txt`);
    seed(`${dir}/v.mp4`);
    seed(`${dir}/s.mp3`);
    await openFolder(page, dir);
    for (const [filter, expected] of [
      ['image', ['i.png']],
      ['video', ['v.mp4']],
      ['audio', ['s.mp3']],
      ['document', ['d.txt']],
      ['all', ['d.txt', 'i.png', 's.mp3', 'v.mp4']],
    ] as const) {
      await manager(page).locator(`[data-command="set-filter"][data-filter="${filter}"]`).click();
      await expect.poll(() => listed(page), { message: filter }).toEqual(expected);
    }
  });

  test('MED-17 sorting by title, size and date in both directions, remembered after reload', async ({ page }) => {
    const dir = folder('sort');
    for (const [name, size, day] of [['a.txt', 30, 2], ['b.txt', 10, 3], ['c.txt', 20, 1]] as const) {
      seed(`${dir}/${name}`, 'x'.repeat(size));
      fs.utimesSync(disk(`${dir}/${name}`), new Date(2024, 0, day), new Date(2024, 0, day));
    }
    await openFolder(page, dir);
    const by = manager(page).locator('select[data-sort="by"]');
    const direction = manager(page).locator('select[data-sort="direction"]');
    try {
      for (const [sortBy, sortDirection, expected] of [
        ['title', 'desc', ['c.txt', 'b.txt', 'a.txt']],
        ['title', 'asc', ['a.txt', 'b.txt', 'c.txt']],
        ['size', 'asc', ['b.txt', 'c.txt', 'a.txt']],
        ['size', 'desc', ['a.txt', 'c.txt', 'b.txt']],
        ['modified', 'desc', ['b.txt', 'a.txt', 'c.txt']],
        ['modified', 'asc', ['c.txt', 'a.txt', 'b.txt']],
      ] as const) {
        await by.selectOption(sortBy);
        await direction.selectOption(sortDirection);
        await expect.poll(() => listed(page), { message: `${sortBy} ${sortDirection}` }).toEqual(expected);
      }
      await page.reload();
      await expect(by).toHaveValue('modified');
      expect(await listed(page)).toEqual(['c.txt', 'a.txt', 'b.txt']);
    } finally {
      await by.selectOption('title');
      await expect.poll(() => listed(page)).toEqual(['a.txt', 'b.txt', 'c.txt']);
    }
  });

  test('MED-18 grid, list and tiles view modes switch and persist', async ({ page }) => {
    const dir = folder('view');
    seed(`${dir}/a.txt`);
    await openFolder(page, dir);
    const view = (mode: string) => manager(page).locator(`[data-command="change-view"][data-view="${mode}"]`);
    // Per the partials, "grid" renders the data table and "list"/"tiles" render media cards.
    const layouts = { list: 'ul.media-list.list', tiles: 'ul.media-list.tiles', grid: 'table.table.data' };
    for (const [mode, selector] of Object.entries(layouts)) {
      await view(mode).click();
      await expect(list(page).locator(selector)).toBeVisible();
      await page.reload();
      await expect(view(mode)).toHaveClass(/\bon\b/);
      await expect(list(page).locator(selector)).toBeVisible();
      await expect(item(page, `${dir}/a.txt`)).toBeVisible();
    }
  });

  test('MED-19 selecting items shows their details in the sidebar', async ({ page, request }) => {
    const dir = folder('details');
    const image = png(60, 40);
    seed(`${dir}/photo.png`, image);
    seed(`${dir}/doc.txt`, 'x'.repeat(2048));
    await openFolder(page, dir);
    await item(page, `${dir}/doc.txt`).click();
    await expect(label(page, 'title')).toHaveText('doc.txt');
    await expect(label(page, 'size')).toHaveText('2.00 KB');
    await expect(label(page, 'last-modified')).not.toBeEmpty();
    const href = await label(page, 'public-url').getAttribute('href');
    expect((await (await request.get(href!)).text()).length).toBe(2048);
    await item(page, `${dir}/photo.png`).click();
    await expect(label(page, 'title')).toHaveText('photo.png');
    await expect(sidebar(page).locator('[data-control="sidebar-thumbnail"] img')).toBeVisible();
    await item(page, `${dir}/doc.txt`).click({ modifiers: ['Shift'] });
    await expect(sidebar(page)).toContainText('Multiple items selected.');
    await expect(label(page, 'title')).toBeHidden();
  });

  test('MED-20 the sidebar can be hidden and shown, remembered after reload', async ({ page }) => {
    const dir = folder('sidebar');
    await openFolder(page, dir);
    await expect(sidebar(page)).toBeVisible();
    try {
      const saved = page.waitForResponse((r) => r.request().method() === 'POST');
      await command(page, 'toggle-sidebar').click();
      await expect(sidebar(page)).toBeHidden();
      await saved;
      await page.reload();
      await expect(sidebar(page)).toBeHidden();
    } finally {
      const saved = page.waitForResponse((r) => r.request().method() === 'POST');
      if (await sidebar(page).isHidden()) {
        await command(page, 'toggle-sidebar').click();
        await saved;
      }
    }
    await page.reload();
    await expect(sidebar(page)).toBeVisible();
  });

  test('MED-21 refresh shows a file added outside the manager', async ({ page }) => {
    const dir = folder('refresh');
    await openFolder(page, dir);
    await expect(item(page, `${dir}/late.txt`)).toHaveCount(0);
    seed(`${dir}/late.txt`);
    await command(page, 'refresh').click();
    await expect(item(page, `${dir}/late.txt`)).toBeVisible();
  });

  test('MED-22 the CMS media URL reaches the same manager', async ({ page }) => {
    const dir = folder('cms');
    seed(`${dir}/shared.txt`);
    await openFolder(page, dir, '/backend/cms/media');
    await expect(page).toHaveURL(/backend\/cms\/media/);
    await expect(item(page, `${dir}/shared.txt`)).toBeVisible();
    await createFolder(page, 'via-cms');
    await expect(item(page, `${dir}/via-cms`)).toBeVisible();
    expect(onDisk(`${dir}/via-cms`)).toBe(true);
  });

  test('MED-27 renaming a file to an existing file name does not overwrite that file', async ({ page }) => {
    const dir = folder('collide-rename');
    seed(`${dir}/a.txt`, 'AAA');
    seed(`${dir}/b.txt`, 'BBB');
    await openFolder(page, dir);
    const form = await openRename(page, item(page, `${dir}/a.txt`));
    await form.locator('input[name=name]').fill('b.txt');
    const response = page.waitForResponse((r) => r.request().method() === 'POST');
    await form.locator('button[type=submit]').click();
    await response;
    expect(fs.readFileSync(disk(`${dir}/b.txt`), 'utf8'), 'existing b.txt content').toBe('BBB');
    expect(fs.readFileSync(disk(`${dir}/a.txt`), 'utf8')).toBe('AAA');
    await expect(page.locator('.sweet-alert.visible')).toContainText(/already exists/);
  });

  test('MED-28 moving a file onto a same-named file does not overwrite that file', async ({ page }) => {
    const dir = folder('collide-move');
    seed(`${dir}/a.txt`, 'source');
    seed(`${dir}/dest/a.txt`, 'target');
    await openFolder(page, dir);
    await item(page, `${dir}/a.txt`).click();
    const popup = await openMove(page);
    await popup.locator('select[name=dest]').selectOption(`${dir}/dest`);
    const response = page.waitForResponse((r) => r.request().method() === 'POST');
    await popup.locator('button[type=submit]').click();
    await response;
    expect(fs.readFileSync(disk(`${dir}/dest/a.txt`), 'utf8'), 'existing destination content').toBe('target');
    expect(fs.readFileSync(disk(`${dir}/a.txt`), 'utf8')).toBe('source');
    await expect(page.locator('.sweet-alert.visible')).toContainText(/already exists/);
  });
});

/** The popup form of the manager, reached from the mail template markdown editor. */
test.describe('Media manager popup', () => {
  /** The popup widget keeps its own current folder, so navigate inside it. */
  async function openPopup(page: Page, dir: string) {
    await page.goto('/backend/system/mailtemplates/create');
    await page.locator('[data-button-code="mediaimage"]').click();
    await manager(page).locator('ul.tree-path li.root a').click();
    await expect(currentFolder(page)).toHaveValue('/');
    await enterFolder(page, root);
    await enterFolder(page, dir);
  }
  const popupButton = (page: Page, name: string) => manager(page).locator(`[data-popup-command="${name}"]`);
  const editorText = (page: Page) => page.locator('.field-markdowneditor .ace_content').first();
  const cropDialog = (page: Page) => page.locator('.control-popup').filter({ has: page.locator('[data-control="media-manager-crop-tool"]') });

  test('MED-23 the selected image is inserted into the editor', async ({ page }) => {
    const dir = folder('insert');
    seed(`${dir}/pic.png`, png(30, 20));
    await openPopup(page, dir);
    await item(page, `${dir}/pic.png`).click();
    await popupButton(page, 'insert').click();
    await expect(manager(page)).toHaveCount(0);
    await expect(editorText(page)).toContainText(`${dir}/pic.png`);
  });

  test('MED-24 crop and insert needs a single image', async ({ page }) => {
    const dir = folder('cropsel');
    seed(`${dir}/a.txt`);
    seed(`${dir}/b.txt`);
    await openPopup(page, dir);
    await item(page, `${dir}/a.txt`).click();
    for (const message of ['The selected item is not an image.', 'Please select a single image.']) {
      const dialog = page.waitForEvent('dialog');
      const click = popupButton(page, 'crop-and-insert').click();
      const native = await dialog;
      expect(native.message()).toBe(message);
      await native.accept();
      await click;
      await item(page, `${dir}/b.txt`).click({ modifiers: ['Shift'] });
    }
    await expect(cropDialog(page)).toHaveCount(0);
  });

  test('MED-25 cropping without a selection is rejected, a selected area is cropped and inserted', async ({ page }) => {
    const dir = folder('crop');
    seed(`${dir}/pic.png`, png(200, 150));
    await openPopup(page, dir);
    await item(page, `${dir}/pic.png`).click();
    await popupButton(page, 'crop-and-insert').click();
    const crop = cropDialog(page);
    const area = crop.locator('.jcrop-holder');
    await expect(area).toBeVisible();
    await crop.locator('button[data-command="insert"]').click();
    await expectAlert(page, 'You must define a crop size before inserting');
    expect(fs.readdirSync(disk(dir))).toEqual(['pic.png']);

    const box = (await crop.locator('.jcrop-holder').boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 110, box.y + 90, { steps: 10 });
    await page.mouse.up();
    await crop.locator('button[data-command="insert"]').click();
    await expect(crop).toHaveCount(0);
    await expect(editorText(page)).toContainText('pic_cropped.png');
    const out = fs.readFileSync(disk(`${dir}/pic_cropped.png`));
    const [width, height] = [out.readUInt32BE(16), out.readUInt32BE(20)];
    expect(Math.abs(width - 100)).toBeLessThanOrEqual(2);
    expect(Math.abs(height - 80)).toBeLessThanOrEqual(2);
  });

  test('MED-26 an image is resized in the crop tool keeping its ratio, and can be restored', async ({ page }) => {
    const dir = folder('resize');
    seed(`${dir}/pic.png`, png(200, 100));
    await openPopup(page, dir);
    await item(page, `${dir}/pic.png`).click();
    await popupButton(page, 'crop-and-insert').click();
    const crop = cropDialog(page);
    await expect(crop.locator('.jcrop-holder')).toBeVisible();
    await crop.locator('button[data-command="resize"]').click();
    const resize = page.locator('.control-popup').filter({ hasText: 'Resize image' }).last();
    const width = resize.locator('input[name=width]');
    await expect(width).toHaveValue('200');
    await width.fill('');
    await width.pressSequentially('80');
    await expect(resize.locator('input[name=height]')).toHaveValue('40');
    await resize.locator('button[type=submit]').click();
    await expect(crop.locator('span[data-label="width"]')).toHaveText('80');
    await expect(crop.locator('span[data-label="height"]')).toHaveText('40');
    const shown = crop.locator('.jcrop-holder img').first();
    await expect.poll(() => shown.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(80);
    await crop.locator('button[data-command="undo-resizing"]').click();
    await expect(crop.locator('span[data-label="width"]')).toHaveText('200');
    expect(fs.readdirSync(disk(dir))).toEqual(['pic.png']);
  });
});
