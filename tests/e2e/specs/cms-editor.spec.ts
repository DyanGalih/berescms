import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import fs from 'node:fs';
import { confirmDialog } from '../support/backend';
import { uid } from '../support/env';
import {
  DisposableTheme, activateTheme, clickSave, errorBox, expectSaveRejected, getCode, handlerResponse,
  listItem, newTemplate, openEditor, openTemplate, pane, panel, save, setCode, showSection, type Section,
} from '../support/cms';

const theme = new DisposableTheme();
let anon: APIRequestContext;

test.beforeAll(async ({ browser, playwright, baseURL }) => {
  theme.create();
  const context = await browser.newContext();
  await activateTheme(await context.newPage(), theme.dir);
  await context.close();
  anon = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
});

test.afterAll(async ({ browser }) => {
  const context = await browser.newContext();
  try {
    await activateTheme(await context.newPage(), 'demo');
  }
  finally {
    await context.close();
    await anon?.dispose();
    theme.remove();
  }
});

/** Status and body of a public page as an anonymous visitor sees it. */
async function visit(url: string) {
  const res = await anon.get(url);
  return { status: res.status(), body: await res.text() };
}

/**
 * Winter draws list checkboxes with a pseudo-element of a zero-height label, which Playwright treats as
 * invisible. Click with the real mouse where the box is drawn and prove it got ticked.
 */
async function tick(page: Page, section: Section, file: string) {
  const item = listItem(page, section, file);
  await item.scrollIntoViewIfNeeded();
  const label = (await item.locator('.checkbox label').boundingBox())!;
  await page.mouse.click(label.x + 8, label.y + 8);
  await expect(item.locator('input[type=checkbox]')).toBeChecked();
}

const field = (page: Page, name: string) => pane(page).locator(`[name="${name}"]`);

async function fillPage(page: Page, values: { title: string; url: string; fileName: string }) {
  await field(page, 'settings[title]').fill(values.title);
  await field(page, 'settings[url]').fill(values.url);
  await field(page, 'fileName').fill(values.fileName);
}

/** Press the editor's delete button and answer its confirmation. */
async function deleteOpenTemplate(page: Page) {
  await pane(page).locator('[data-control="delete-button"]').click();
  const response = handlerResponse(page, 'onDelete');
  await confirmDialog(page);
  expect((await response).status()).toBe(200);
}

/** Seed a page on disk and open it in the editor. */
async function openSeededPage(page: Page, name = uid('pg'), markup = '<p>original</p>') {
  theme.writePage(name, `/${name}`, markup);
  await openEditor(page, 'pages');
  await openTemplate(page, 'pages', `${name}.htm`);
  return name;
}

test.describe('CMS editor - pages', () => {
  test('CMS-01 create a page: title presets URL and file name, file is written and the URL renders in the layout', async ({ page }) => {
    const name = uid('pg');
    await openEditor(page, 'pages');
    await newTemplate(page, 'pages');
    // The title→URL/file-name preset binds after the tab renders; typing earlier is lost on a busy server.
    await page.waitForFunction(() => {
      const $ = (window as any).jQuery;
      const url = $('#cms-master-tabs > .tab-content > .tab-pane.active [name="settings[url]"]');
      return url.length > 0 && !!url.data('oc.inputPreset');
    });
    await field(page, 'settings[title]').pressSequentially(`Created ${name}`);
    await expect(field(page, 'settings[url]')).toHaveValue(`/created-${name}`);
    await expect(field(page, 'fileName')).toHaveValue(`created-${name}`);
    await field(page, 'settings[layout]').selectOption('default');
    await setCode(page, `<p>body-${name}</p>`);
    await save(page);

    await expect(listItem(page, 'pages', `created-${name}.htm`)).toContainText(`Created ${name}`);
    expect(theme.read(`pages/created-${name}.htm`)).toContain(`url = "/created-${name}"`);
    await expect(pane(page).locator('[data-control="preview-button"]')).toHaveAttribute('href', new RegExp(`/created-${name}$`));
    const res = await visit(`/created-${name}`);
    expect(res.status).toBe(200);
    expect(res.body).toContain(`<p>body-${name}</p>`);
    expect(res.body).toContain(`<title>Winter CMS - Created ${name}</title>`);
    expect(res.body).toContain('id="layout-footer"');
  });

  test('CMS-02 edit title, markup and layout: the saved values persist and the public page reflects them', async ({ page }) => {
    const layout = uid('ly');
    theme.write(`layouts/${layout}.htm`, `==\n<div id="wrap-${layout}">{% page %}</div>\n`);
    const name = await openSeededPage(page);

    await field(page, 'settings[title]').fill('Edited title');
    await field(page, 'settings[layout]').selectOption(layout);
    await setCode(page, '<p>edited markup</p>');
    await save(page);

    let res = await visit(`/${name}`);
    expect(res.body).toContain(`<div id="wrap-${layout}"><p>edited markup</p></div>`);

    await page.reload();
    await showSection(page, 'pages');
    await openTemplate(page, 'pages', `${name}.htm`);
    await expect(field(page, 'settings[title]')).toHaveValue('Edited title');
    await expect(field(page, 'settings[layout]')).toHaveValue(layout);
    expect((await getCode(page)).trim()).toBe('<p>edited markup</p>');

    await field(page, 'settings[layout]').selectOption('');
    await save(page);
    res = await visit(`/${name}`);
    expect(res.body.trim()).toBe('<p>edited markup</p>');
  });

  test('CMS-03 meta title and meta description are saved and rendered by the layout', async ({ page }) => {
    const name = await openSeededPage(page);
    await field(page, 'settings[layout]').selectOption('default');
    await pane(page).locator('.primary-tabs .nav-tabs a[title="Meta"]').click();
    await field(page, 'settings[meta_title]').fill(`MetaT ${name}`);
    await field(page, 'settings[meta_description]').fill(`MetaD ${name}`);
    await save(page);

    const res = await visit(`/${name}`);
    expect(res.body).toContain(`<meta name="title" content="MetaT ${name}">`);
    expect(res.body).toContain(`<meta name="description" content="MetaD ${name}">`);
  });

  test('CMS-04 a hidden page is not found for visitors but visible to a signed-in administrator', async ({ page }) => {
    const name = await openSeededPage(page, uid('pg'), '<p>secret-draft</p>');
    expect((await visit(`/${name}`)).status).toBe(200);
    await pane(page).locator('[data-field-name="settings[is_hidden]"] label').last().click();
    await save(page);

    const res = await visit(`/${name}`);
    expect(res.status).toBe(404);
    expect(res.body).not.toContain('secret-draft');
    const signedIn = await page.request.get(`/${name}`);
    expect(signedIn.status()).toBe(200);
    expect(await signedIn.text()).toContain('secret-draft');
  });

  test('CMS-05 PHP code section is saved and its variables render in the markup', async ({ page }) => {
    const name = await openSeededPage(page);
    await setCode(page, '<p>{{ greeting }}</p>');
    await pane(page).locator('.secondary-tabs .nav-tabs a[title="Code"]').click();
    await setCode(page, "<?php\nfunction onStart()\n{\n    $this['greeting'] = 'from-code-' . (20 + 22);\n}\n?>", 'code');
    await save(page);

    expect(theme.read(`pages/${name}.htm`)).toContain('function onStart()');
    expect((await visit(`/${name}`)).body).toContain('<p>from-code-42</p>');
  });

  test('CMS-06 rename a page file: the old file is removed and the URL still renders', async ({ page }) => {
    const name = await openSeededPage(page, uid('pg'), '<p>renamed body</p>');
    await field(page, 'fileName').fill(`${name}-renamed.htm`);
    await save(page);

    await expect(listItem(page, 'pages', `${name}-renamed.htm`)).toBeVisible();
    await expect(listItem(page, 'pages', `${name}.htm`)).toHaveCount(0);
    expect(theme.exists(`pages/${name}-renamed.htm`)).toBe(true);
    expect(theme.exists(`pages/${name}.htm`)).toBe(false);
    expect((await visit(`/${name}`)).body).toContain('renamed body');
  });

  test('CMS-07 delete a page from the editor after confirmation; cancelling keeps it', async ({ page }) => {
    const name = await openSeededPage(page);
    await pane(page).locator('[data-control="delete-button"]').click();
    await page.locator('.sweet-alert.visible button.cancel').click();
    await expect(page.locator('.sweet-alert.visible')).toHaveCount(0);
    expect(theme.exists(`pages/${name}.htm`)).toBe(true);

    await deleteOpenTemplate(page);
    await expect(listItem(page, 'pages', `${name}.htm`)).toHaveCount(0);
    await expect(page.locator('#cms-master-tabs .nav-tabs li')).toHaveCount(0);
    expect(theme.exists(`pages/${name}.htm`)).toBe(false);
    expect((await visit(`/${name}`)).status).toBe(404);
  });

  test('CMS-08 file name without extension in a subfolder is saved as .htm and grouped in the list', async ({ page }) => {
    const dir = uid('dir');
    await openEditor(page, 'pages');
    await newTemplate(page, 'pages');
    await fillPage(page, { title: 'Nested', url: `/${dir}`, fileName: `${dir}/nested` });
    await save(page);

    expect(theme.exists(`pages/${dir}/nested.htm`)).toBe(true);
    await expect(field(page, 'templatePath')).toHaveValue(`${dir}/nested.htm`);
    const group = panel(page, 'pages').locator('li.group', { has: page.locator('h4', { hasText: dir }) });
    await expect(group.locator(`li[data-item-path="${dir}/nested.htm"]`)).toBeAttached();
    expect((await visit(`/${dir}`)).status).toBe(200);
  });

  const invalidPages: { id: string; what: string; values: (n: string) => { title: string; url: string; fileName: string }; message: RegExp }[] = [
    { id: 'CMS-09', what: 'missing title', values: (n) => ({ title: '', url: `/${n}`, fileName: n }), message: /title field is required/i },
    { id: 'CMS-10', what: 'missing URL', values: (n) => ({ title: n, url: '', fileName: n }), message: /url field is required/i },
    { id: 'CMS-11', what: 'URL without a leading slash', values: (n) => ({ title: n, url: n, fileName: n }), message: /Invalid URL format/ },
    { id: 'CMS-12', what: 'URL with a space', values: (n) => ({ title: n, url: `/${n} x`, fileName: n }), message: /Invalid URL format/ },
    { id: 'CMS-13', what: 'missing file name', values: (n) => ({ title: n, url: `/${n}`, fileName: '' }), message: /File Name field is required/ },
    { id: 'CMS-14', what: 'file name with invalid characters', values: (n) => ({ title: n, url: `/${n}`, fileName: `${n} bad!` }), message: /Invalid file name/ },
    { id: 'CMS-15', what: 'file name with a disallowed extension', values: (n) => ({ title: n, url: `/${n}`, fileName: `${n}.php` }), message: /Invalid file extension: php/ },
  ];

  for (const { id, what, values, message } of invalidPages) {
    test(`${id} a new page with ${what} is rejected and nothing is written`, async ({ page }) => {
      const name = uid('bad');
      const before = fs.readdirSync(theme.path('pages')).sort();
      await openEditor(page, 'pages');
      await newTemplate(page, 'pages');
      await fillPage(page, values(name));
      await expectSaveRejected(page, message);
      expect(fs.readdirSync(theme.path('pages')).sort()).toEqual(before);
    });
  }

  test('CMS-16 creating a page with an existing file name is rejected and the original is untouched', async ({ page }) => {
    const name = uid('pg');
    theme.writePage(name, `/${name}`, '<p>first owner</p>');
    const original = theme.read(`pages/${name}.htm`);
    await openEditor(page, 'pages');
    await newTemplate(page, 'pages');
    await fillPage(page, { title: 'Second', url: `/${name}-second`, fileName: name });
    await expectSaveRejected(page, /already exists/);
    expect(theme.read(`pages/${name}.htm`)).toBe(original);
  });

  test('CMS-17 renaming a page onto another existing file is rejected and both files are untouched', async ({ page }) => {
    const other = uid('pg');
    theme.writePage(other, `/${other}`, '<p>other</p>');
    const otherContent = theme.read(`pages/${other}.htm`);
    const name = await openSeededPage(page);
    const content = theme.read(`pages/${name}.htm`);

    await field(page, 'fileName').fill(`${other}.htm`);
    await expectSaveRejected(page, /already exists/);
    expect(theme.read(`pages/${other}.htm`)).toBe(otherContent);
    expect(theme.read(`pages/${name}.htm`)).toBe(content);
  });
});

test.describe('CMS editor - partials and layouts', () => {
  test('CMS-18 create a partial and it renders inside a page that includes it', async ({ page }) => {
    const name = uid('pt');
    theme.writePage(`${name}-host`, `/${name}`, `{% partial "${name}" %}`);
    await openEditor(page, 'partials');
    await newTemplate(page, 'partials');
    await field(page, 'fileName').fill(name);
    await field(page, 'settings[description]').fill(`Desc ${name}`);
    await setCode(page, `<aside>partial-${name}</aside>`);
    await save(page);

    await expect(listItem(page, 'partials', `${name}.htm`)).toContainText(`Desc ${name}`);
    expect(theme.exists(`partials/${name}.htm`)).toBe(true);
    expect((await visit(`/${name}`)).body).toContain(`<aside>partial-${name}</aside>`);
  });

  test('CMS-19 edit and rename a partial: the including page shows the change under the new name', async ({ page }) => {
    const name = uid('pt');
    theme.write(`partials/${name}.htm`, '<i>old partial</i>\n');
    theme.writePage(`${name}-host`, `/${name}`, `{% partial "${name}-new" %}`);
    await openEditor(page, 'partials');
    await openTemplate(page, 'partials', `${name}.htm`);
    await setCode(page, '<i>new partial</i>');
    await field(page, 'fileName').fill(`${name}-new`);
    await save(page);

    await expect(listItem(page, 'partials', `${name}-new.htm`)).toBeVisible();
    expect(theme.exists(`partials/${name}.htm`)).toBe(false);
    expect((await visit(`/${name}`)).body).toContain('<i>new partial</i>');
  });

  test('CMS-20 delete a partial from the editor', async ({ page }) => {
    const name = uid('pt');
    theme.write(`partials/${name}.htm`, '<i>bye</i>\n');
    await openEditor(page, 'partials');
    await openTemplate(page, 'partials', `${name}.htm`);
    await deleteOpenTemplate(page);
    await expect(listItem(page, 'partials', `${name}.htm`)).toHaveCount(0);
    expect(theme.exists(`partials/${name}.htm`)).toBe(false);
  });

  test('CMS-21 create a layout: it becomes selectable on a page and wraps that page', async ({ page }) => {
    const name = uid('ly');
    theme.writePage(`${name}-host`, `/${name}`, '<p>inner</p>');
    await openEditor(page, 'layouts');
    await newTemplate(page, 'layouts');
    await field(page, 'fileName').fill(name);
    await field(page, 'settings[description]').fill(`Desc ${name}`);
    await setCode(page, `<main data-l="${name}">{% page %}</main>`);
    await save(page);
    expect(theme.exists(`layouts/${name}.htm`)).toBe(true);
    await expect(listItem(page, 'layouts', `${name}.htm`)).toContainText(`Desc ${name}`);

    await showSection(page, 'pages');
    await openTemplate(page, 'pages', `${name}-host.htm`);
    await field(page, 'settings[layout]').selectOption(name);
    await save(page);
    expect((await visit(`/${name}`)).body).toContain(`<main data-l="${name}"><p>inner</p></main>`);
  });

  test('CMS-22 edit and rename a layout', async ({ page }) => {
    const name = uid('ly');
    theme.write(`layouts/${name}.htm`, '==\n<b>old</b>{% page %}\n');
    theme.writePage(`${name}-host`, `/${name}`, '<p>inner</p>', { layout: `${name}-new` });
    await openEditor(page, 'layouts');
    await openTemplate(page, 'layouts', `${name}.htm`);
    await setCode(page, '<b>new</b>{% page %}');
    await field(page, 'fileName').fill(`${name}-new`);
    await save(page);

    await expect(listItem(page, 'layouts', `${name}-new.htm`)).toBeVisible();
    expect(theme.exists(`layouts/${name}.htm`)).toBe(false);
    expect((await visit(`/${name}`)).body).toContain('<b>new</b><p>inner</p>');
  });

  test('CMS-23 delete a layout: it disappears from the list and from the page layout options', async ({ page }) => {
    const name = uid('ly');
    theme.write(`layouts/${name}.htm`, '==\n{% page %}\n');
    theme.writePage(`${name}-host`, `/${name}`, '<p>inner</p>');
    await openEditor(page, 'layouts');
    await openTemplate(page, 'layouts', `${name}.htm`);
    await deleteOpenTemplate(page);
    await expect(listItem(page, 'layouts', `${name}.htm`)).toHaveCount(0);
    expect(theme.exists(`layouts/${name}.htm`)).toBe(false);

    await showSection(page, 'pages');
    await openTemplate(page, 'pages', `${name}-host.htm`);
    await expect(field(page, 'settings[layout]').locator('option[value="default"]')).toHaveCount(1);
    await expect(field(page, 'settings[layout]').locator(`option[value="${name}"]`)).toHaveCount(0);
  });
});

test.describe('CMS editor - content files', () => {
  const created = [
    { ext: 'htm', source: '<em>html-block</em>', rendered: '<em>html-block</em>' },
    { ext: 'txt', source: 'a <b> & c', rendered: 'a &lt;b&gt; &amp; c' },
    { ext: 'md', source: '# Markdown head', rendered: '<h1>Markdown head</h1>' },
  ];

  test('CMS-24 create htm, txt and md content files; each renders according to its type', async ({ page }) => {
    const name = uid('ct');
    theme.writePage(`${name}-host`, `/${name}`, created.map((c) => `{% content "${name}.${c.ext}" %}`).join('\n'));
    await openEditor(page, 'content');
    for (const c of created) {
      await newTemplate(page, 'content');
      await field(page, 'fileName').fill(`${name}.${c.ext}`);
      await setCode(page, c.source);
      await save(page);
      await expect(listItem(page, 'content', `${name}.${c.ext}`)).toBeVisible();
      expect(theme.read(`content/${name}.${c.ext}`)).toBe(c.source);
    }

    const res = await visit(`/${name}`);
    for (const c of created) expect(res.body).toContain(c.rendered);
  });

  test('CMS-25 edit an existing HTML content file in the rich editor and save', async ({ page }) => {
    const name = uid('ct');
    theme.write(`content/${name}.htm`, '<p>before edit</p>');
    theme.writePage(`${name}-host`, `/${name}`, `{% content "${name}.htm" %}`);
    await openEditor(page, 'content');
    await openTemplate(page, 'content', `${name}.htm`);
    const rich = pane(page).locator('[data-field-name="markup"] .fr-element');
    await expect(rich).toContainText('before edit');
    await rich.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('after edit');
    await save(page);

    expect(theme.read(`content/${name}.htm`)).toContain('after edit');
    expect(theme.read(`content/${name}.htm`)).not.toContain('before edit');
    expect((await visit(`/${name}`)).body).toContain('after edit');
  });

  test('CMS-26 rename and then delete a content file', async ({ page }) => {
    const name = uid('ct');
    theme.write(`content/${name}.txt`, 'keep me');
    await openEditor(page, 'content');
    await openTemplate(page, 'content', `${name}.txt`);
    await field(page, 'fileName').fill(`${name}-new.txt`);
    await save(page);
    await expect(listItem(page, 'content', `${name}-new.txt`)).toBeVisible();
    expect(theme.exists(`content/${name}.txt`)).toBe(false);
    expect(theme.read(`content/${name}-new.txt`)).toBe('keep me');

    await deleteOpenTemplate(page);
    await expect(listItem(page, 'content', `${name}-new.txt`)).toHaveCount(0);
    expect(theme.exists(`content/${name}-new.txt`)).toBe(false);
  });

  test('CMS-27 a content file with a disallowed extension is rejected', async ({ page }) => {
    const name = uid('ct');
    await openEditor(page, 'content');
    await newTemplate(page, 'content');
    await field(page, 'fileName').fill(`${name}.css`);
    await setCode(page, 'x');
    await expectSaveRejected(page, /Invalid file extension: css/);
    expect(theme.exists(`content/${name}.css`)).toBe(false);
  });
});

const assetItem = (page: Page, file: string) => listItem(page, 'assets', file);

/** The asset list remembers its folder and search term in the session; start each case from the theme root. */
async function openAssets(page: Page) {
  await openEditor(page, 'assets');
  const search = panel(page, 'assets').locator('input[name=search]');
  if (await search.inputValue()) {
    const response = page.waitForResponse((r) => /::onSearch/.test(r.request().headers()['x-winter-request-handler'] ?? ''));
    await search.fill('');
    await response;
  }
  const parent = panel(page, 'assets').locator('p.parent > a');
  while (await parent.count()) {
    const response = page.waitForResponse((r) => /::onOpenDirectory/.test(r.request().headers()['x-winter-request-handler'] ?? ''));
    await parent.click();
    await response;
  }
}

const popup = (page: Page) => page.locator('.control-popup.modal .modal-content:visible');

test.describe('CMS editor - assets', () => {
  test('CMS-28 create a CSS asset, edit it, and the public theme URL serves the saved content', async ({ page }) => {
    const name = uid('as');
    await openAssets(page);
    await newTemplate(page, 'assets');
    await field(page, 'fileName').fill(`${name}.css`);
    await setCode(page, `.a-${name}{color:red}`, 'content');
    await save(page);
    await expect(assetItem(page, `${name}.css`)).toBeVisible();
    expect(theme.read(`assets/${name}.css`)).toBe(`.a-${name}{color:red}`);

    await setCode(page, `.a-${name}{color:blue}`, 'content');
    await save(page);
    expect((await visit(`/themes/${theme.dir}/assets/${name}.css`)).body).toBe(`.a-${name}{color:blue}`);
  });

  test('CMS-29 open, rename via File Name, then delete an asset from the editor', async ({ page }) => {
    const name = uid('as');
    theme.write(`assets/${name}.js`, `// ${name}`);
    await openAssets(page);
    await openTemplate(page, 'assets', `${name}.js`);
    expect(await getCode(page, 'content')).toBe(`// ${name}`);
    await field(page, 'fileName').fill(`${name}-new.js`);
    await save(page);
    await expect(assetItem(page, `${name}-new.js`)).toBeVisible();
    await expect(assetItem(page, `${name}.js`)).toHaveCount(0);
    expect(theme.exists(`assets/${name}.js`)).toBe(false);

    await deleteOpenTemplate(page);
    await expect(assetItem(page, `${name}-new.js`)).toHaveCount(0);
    expect(theme.exists(`assets/${name}-new.js`)).toBe(false);
  });

  test('CMS-30 asset file name is required, limited to editable types and may not contain invalid path parts', async ({ page }) => {
    const name = uid('as');
    await openAssets(page);
    await newTemplate(page, 'assets');
    await setCode(page, 'x', 'content');
    await expectSaveRejected(page, /File Name field is required/);
    await field(page, 'fileName').fill(`${name}.php`);
    await expectSaveRejected(page, /Invalid file extension: php/);
    await field(page, 'fileName').fill(`${name} bad!.css`);
    await expectSaveRejected(page, /Invalid file name/);
    expect(fs.readdirSync(theme.path('assets')).filter((f) => f.startsWith(name))).toEqual([]);
  });

  test('CMS-31 creating an asset over an existing file is rejected and the original is untouched', async ({ page }) => {
    const name = uid('as');
    theme.write(`assets/${name}.css`, 'original');
    await openAssets(page);
    await newTemplate(page, 'assets');
    await field(page, 'fileName').fill(`${name}.css`);
    await setCode(page, 'overwrite', 'content');
    await expectSaveRejected(page, /already exists/);
    expect(theme.read(`assets/${name}.css`)).toBe('original');
  });

  test('CMS-32 delete in an open asset removes that asset even if the File Name field was changed and not saved', async ({ page }) => {
    const open = uid('open');
    const other = uid('other');
    theme.write(`assets/${open}.css`, 'open');
    theme.write(`assets/${other}.css`, 'other');
    await openAssets(page);
    await openTemplate(page, 'assets', `${open}.css`);
    await field(page, 'fileName').fill(`${other}.css`);
    await deleteOpenTemplate(page);

    expect(theme.exists(`assets/${other}.css`), 'the file that was never opened must survive').toBe(true);
    expect(theme.exists(`assets/${open}.css`), 'the opened file must be deleted').toBe(false);
  });

  async function newDirectory(page: Page, name: string) {
    await panel(page, 'assets').locator('[data-control="create-asset"]').click();
    await page.getByRole('menuitem', { name: /Create directory/ }).click();
    await popup(page).locator('input[name=name]').fill(name);
    const response = page.waitForResponse((r) => /::onNewDirectory/.test(r.request().headers()['x-winter-request-handler'] ?? ''));
    await popup(page).locator('button[type=submit]').click();
    return response;
  }

  test('CMS-33 create a directory, open it and create a file inside it', async ({ page }) => {
    const dir = uid('dir');
    await openAssets(page);
    expect((await newDirectory(page, dir)).status()).toBe(200);
    await expect(assetItem(page, dir)).toBeVisible();
    await assetItem(page, dir).locator('> a').click();
    await expect(panel(page, 'assets').locator('p.parent > a')).toContainText(dir);

    await newTemplate(page, 'assets');
    await expect(field(page, 'fileName')).toHaveValue(dir);
    await field(page, 'fileName').fill(`${dir}/inside.css`);
    await save(page);
    await expect(assetItem(page, `${dir}/inside.css`)).toBeVisible();
    expect(theme.exists(`assets/${dir}/inside.css`)).toBe(true);
  });

  const badDirectories = [
    { name: '', message: /Name cannot be empty/i },
    { name: 'bad!name', message: /Path can contain only|Name contains invalid/i },
    { name: 'css', message: /already exists/i },
  ];

  test('CMS-34 a directory with an empty, invalid or already used name is rejected', async ({ page }) => {
    await openAssets(page);
    for (const bad of badDirectories) {
      const before = fs.readdirSync(theme.path('assets')).sort();
      expect((await newDirectory(page, bad.name)).status()).toBeGreaterThanOrEqual(400);
      await expect(errorBox(page)).toContainText(bad.message);
      expect(fs.readdirSync(theme.path('assets')).sort()).toEqual(before);
      await page.reload();
      await showSection(page, 'assets');
    }
  });

  async function renameFromList(page: Page, file: string, newName: string) {
    await assetItem(page, file).hover();
    // Winter draws the icon on a pseudo-element of a `visibility: hidden` link, so only the actionability check is skipped.
    await assetItem(page, file).locator('.controls a[data-control=popup]').click({ force: true });
    await popup(page).locator('input[name=name]').fill(newName);
    const response = page.waitForResponse((r) => /::onApplyName/.test(r.request().headers()['x-winter-request-handler'] ?? ''));
    await popup(page).locator('button[type=submit]').click();
    return response;
  }

  test('CMS-35 rename an asset from the list popup', async ({ page }) => {
    const name = uid('as');
    theme.write(`assets/${name}.css`, 'body');
    await openAssets(page);
    expect((await renameFromList(page, `${name}.css`, `${name}-r.css`)).status()).toBe(200);
    await expect(assetItem(page, `${name}-r.css`)).toBeVisible();
    await expect(assetItem(page, `${name}.css`)).toHaveCount(0);
    expect(theme.read(`assets/${name}-r.css`)).toBe('body');
    expect(theme.exists(`assets/${name}.css`)).toBe(false);
  });

  test('CMS-36 list rename rejects an empty, invalid, disallowed-type or already used name', async ({ page }) => {
    const name = uid('as');
    theme.write(`assets/${name}.css`, 'mine');
    theme.write(`assets/${name}-taken.css`, 'taken');
    const cases = [
      { to: '', message: /Name cannot be empty/i },
      { to: 'bad!.css', message: /Path can contain only|Name contains invalid/i },
      { to: `${name}.php`, message: /Only the following file types are allowed|not allowed/i },
      { to: `${name}-taken.css`, message: /already exists/i },
    ];
    await openAssets(page);
    for (const c of cases) {
      expect((await renameFromList(page, `${name}.css`, c.to)).status()).toBeGreaterThanOrEqual(400);
      await expect(errorBox(page)).toContainText(c.message);
      expect(theme.read(`assets/${name}.css`)).toBe('mine');
      expect(theme.read(`assets/${name}-taken.css`)).toBe('taken');
      await page.reload();
      await showSection(page, 'assets');
    }
  });

  async function upload(page: Page, fileName: string, content: string) {
    await panel(page, 'assets').locator('[data-control="create-asset"]').click();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('menuitem', { name: /Upload file/ }).click();
    const response = page.waitForResponse((r) => /::onUpload/.test(r.request().headers()['x-winter-request-handler'] ?? ''));
    await (await chooser).setFiles({ name: fileName, mimeType: 'application/octet-stream', buffer: Buffer.from(content) });
    return response;
  }

  test('CMS-37 upload an allowed asset file', async ({ page }) => {
    const name = uid('up');
    await openAssets(page);
    await upload(page, `${name}.css`, '.uploaded{}');
    await expect(assetItem(page, `${name}.css`)).toBeVisible();
    expect(theme.read(`assets/${name}.css`)).toBe('.uploaded{}');
  });

  test('CMS-38 upload of a disallowed file type is rejected', async ({ page }) => {
    const name = uid('up');
    await openAssets(page);
    await upload(page, `${name}.php`, '<?php echo 1;');
    await expect(errorBox(page)).toContainText(/Only the following file types are allowed|not allowed/i);
    expect(theme.exists(`assets/${name}.php`)).toBe(false);
  });

  async function openMovePopup(page: Page) {
    await panel(page, 'assets').locator('[data-control="asset-tools"]').click();
    await page.getByRole('menuitem', { name: /Move/ }).click();
    await expect(popup(page).locator('select[name=dest]')).toBeAttached();
  }

  async function submitMove(page: Page) {
    const response = page.waitForResponse((r) => /::onMove$/.test(r.request().headers()['x-winter-request-handler'] ?? ''));
    await popup(page).locator('button[type=submit]').click();
    return response;
  }

  test('CMS-39 move a selected asset into a directory; a destination is required', async ({ page }) => {
    const name = uid('mv');
    theme.write(`assets/${name}.css`, 'move me');
    theme.write(`assets/${name}-dir/keep.css`, 'keep');
    await openAssets(page);
    await tick(page, 'assets', `${name}.css`);
    await openMovePopup(page);
    expect((await submitMove(page)).status()).toBeGreaterThanOrEqual(400);
    await expect(errorBox(page)).toContainText(/select.*(destination|directory)/i);
    expect(theme.exists(`assets/${name}.css`)).toBe(true);

    await openAssets(page);
    const box = assetItem(page, `${name}.css`).locator('input[type=checkbox]');
    if (!(await box.isChecked())) await tick(page, 'assets', `${name}.css`);
    await openMovePopup(page);
    await popup(page).locator('select[name=dest]').selectOption(`/${name}-dir`);
    expect((await submitMove(page)).status()).toBe(200);
    await expect(assetItem(page, `${name}.css`)).toHaveCount(0);
    expect(theme.read(`assets/${name}-dir/${name}.css`)).toBe('move me');
    expect(theme.exists(`assets/${name}.css`)).toBe(false);
  });

  async function deleteSelectedAssets(page: Page, files: string[]) {
    for (const file of files) await tick(page, 'assets', file);
    await panel(page, 'assets').locator('[data-control="asset-tools"]').click();
    const response = page.waitForResponse((r) => /::onDeleteFiles/.test(r.request().headers()['x-winter-request-handler'] ?? ''));
    page.once('dialog', (d) => d.accept());
    await page.locator('a[data-control="delete-asset"]:visible').click();
    await response;
  }

  test('CMS-40 delete several selected assets and an empty directory', async ({ page }) => {
    const name = uid('del');
    theme.write(`assets/${name}-a.css`, 'a');
    theme.write(`assets/${name}-b.css`, 'b');
    theme.write(`assets/${name}-keep.css`, 'k');
    fs.mkdirSync(theme.path(`assets/${name}-empty`));
    const doomed = [`${name}-a.css`, `${name}-b.css`, `${name}-empty`];
    await openAssets(page);
    await deleteSelectedAssets(page, doomed);
    for (const file of doomed) {
      await expect(assetItem(page, file)).toHaveCount(0);
      expect(theme.exists(`assets/${file}`)).toBe(false);
    }
    await expect(assetItem(page, `${name}-keep.css`)).toBeVisible();
  });

  test('CMS-41 deleting a directory that is not empty is refused', async ({ page }) => {
    const dir = uid('full');
    theme.write(`assets/${dir}/file.css`, 'x');
    await openAssets(page);
    await deleteSelectedAssets(page, [dir]);
    await expect(errorBox(page)).toContainText(/not empty/i);
    expect(theme.read(`assets/${dir}/file.css`)).toBe('x');
    await expect(assetItem(page, dir)).toBeVisible();
  });

  test('CMS-42 asset search finds files in sub-directories and reports no match', async ({ page }) => {
    const name = uid('find');
    theme.write(`assets/${name}-dir/${name}-deep.css`, 'x');
    await openAssets(page);
    const search = panel(page, 'assets').locator('input[name=search]');
    await search.fill(`${name}-deep`);
    await expect(assetItem(page, `${name}-dir/${name}-deep.css`)).toBeVisible();
    await expect(panel(page, 'assets').locator('li.file')).toHaveCount(1);
    await search.fill(`${name}-nothing`);
    await expect(panel(page, 'assets').locator('li.file')).toHaveCount(0);
    await expect(panel(page, 'assets').locator('p.no-data')).toBeVisible();
    await search.fill('');
    await expect(assetItem(page, `${name}-dir`)).toBeVisible();
  });
});

test.describe('CMS editor - template lists', () => {
  test('CMS-43 search pages by title, URL or file name, with an empty-result message', async ({ page }) => {
    const name = uid('srch');
    theme.writePage(`${name}-file`, `/${name}-address`, '<p>x</p>', { title: `${name}-heading` });
    await openEditor(page, 'pages');
    const search = panel(page, 'pages').locator('input[name=search]');
    const items = panel(page, 'pages').locator('li.item');
    for (const term of [`${name}-heading`, `${name}-address`, `${name}-file`]) {
      await search.fill(term);
      await expect(items).toHaveCount(1);
      await expect(items).toHaveAttribute('data-item-path', `${name}-file.htm`);
      await search.fill('');
      await expect(listItem(page, 'pages', 'home.htm')).toBeVisible();
    }
    await search.fill(`${name}-absent`);
    await expect(items).toHaveCount(0);
    await expect(panel(page, 'pages').locator('p.no-data')).toContainText('No pages found');
    await search.fill('');
    await expect(listItem(page, 'pages', 'home.htm')).toBeVisible();
  });

  for (const { id, section, dir } of [
    { id: 'CMS-44', section: 'partials' as Section, dir: 'partials' },
    { id: 'CMS-45', section: 'layouts' as Section, dir: 'layouts' },
    { id: 'CMS-46', section: 'content' as Section, dir: 'content' },
  ]) {
    test(`${id} search filters the ${section} list by file name`, async ({ page }) => {
      const name = uid('srch');
      theme.write(`${dir}/${name}.htm`, '<p>x</p>\n');
      await openEditor(page, section);
      const search = panel(page, section).locator('input[name=search]');
      const items = panel(page, section).locator('li.item');
      await search.fill(name);
      await expect(items).toHaveCount(1);
      await expect(items).toHaveAttribute('data-item-path', `${name}.htm`);
      await search.fill(`${name}-absent`);
      await expect(items).toHaveCount(0);
      await expect(panel(page, section).locator('p.no-data')).toBeVisible();
      await search.fill('');
      await expect(listItem(page, section, `${name}.htm`)).toBeVisible();
      await expect.poll(() => items.count()).toBeGreaterThan(0);
    });
  }

  test('CMS-47 sort the page list by URL, title and file name', async ({ page }) => {
    const p = uid('sort');
    // Three pages whose order differs under each sort key.
    theme.writePage(`${p}-a`, `/${p}-3`, 'x', { title: `${p}-2` });
    theme.writePage(`${p}-b`, `/${p}-1`, 'x', { title: `${p}-3` });
    theme.writePage(`${p}-c`, `/${p}-2`, 'x', { title: `${p}-1` });
    await openEditor(page, 'pages');
    const order = () => panel(page, 'pages').locator(`li.item[data-item-path^="${p}-"]`)
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-item-path')!.slice(-5, -4)).join(''));
    const sortBy = async (label: string) => {
      await panel(page, 'pages').locator('button.wn-icon-sort-alpha-asc').click();
      await page.getByRole('menuitem', { name: label, exact: true }).click();
    };

    await sortBy('Page URL');
    await expect.poll(order).toBe('bca');
    await sortBy('Page title');
    await expect.poll(order).toBe('cab');
    await sortBy('Page file name');
    await expect.poll(order).toBe('abc');
  });

  for (const { id, section, type, dir } of [
    { id: 'CMS-48', section: 'pages' as Section, type: 'page', dir: 'pages' },
    { id: 'CMS-49', section: 'partials' as Section, type: 'partial', dir: 'partials' },
    { id: 'CMS-50', section: 'layouts' as Section, type: 'layout', dir: 'layouts' },
    { id: 'CMS-51', section: 'content' as Section, type: 'content', dir: 'content' },
  ]) {
    test(`${id} delete multiple selected ${section}; dismissing the confirmation keeps them`, async ({ page }) => {
      const name = uid('multi');
      const files = ['a', 'b', 'keep'].map((s) => `${name}-${s}.htm`);
      for (const [i, file] of files.entries()) {
        if (type === 'page') theme.writePage(file.replace('.htm', ''), `/${name}-${i}`, 'x');
        else theme.write(`${dir}/${file}`, '<p>x</p>\n');
      }
      await openEditor(page, section);
      const trash = panel(page, section).locator('[data-control="delete-template"]');
      await expect(trash).toBeHidden();
      await openTemplate(page, section, files[0]);
      for (const file of files.slice(0, 2)) await tick(page, section, file);
      await expect(trash).toBeVisible();

      page.once('dialog', (d) => d.dismiss());
      await trash.click();
      for (const file of files) expect(theme.exists(`${dir}/${file}`)).toBe(true);

      page.once('dialog', (d) => d.accept());
      const response = handlerResponse(page, 'onDeleteTemplates');
      await trash.click();
      expect((await response).status()).toBe(200);
      for (const file of files.slice(0, 2)) {
        await expect(listItem(page, section, file)).toHaveCount(0);
        expect(theme.exists(`${dir}/${file}`)).toBe(false);
      }
      await expect(listItem(page, section, files[2])).toBeVisible();
      expect(theme.exists(`${dir}/${files[2]}`)).toBe(true);
      // The open tab of a deleted template is closed.
      await expect(page.locator('#cms-master-tabs .nav-tabs li')).toHaveCount(0);
    });
  }
});

test.describe('CMS editor - concurrency, unsaved changes and edit theme', () => {
  async function conflict(page: Page) {
    const name = await openSeededPage(page);
    await setCode(page, '<p>mine</p>');
    theme.changeOnDisk(`pages/${name}.htm`, `title = "Theirs"\nurl = "/${name}"\n==\n<p>theirs</p>\n`);
    await clickSave(page);
    await expect(popup(page)).toContainText(/changed/i);
    expect(theme.read(`pages/${name}.htm`)).toContain('<p>theirs</p>');
    return name;
  }

  test('CMS-52 conflict dialog: Reload replaces the editor with the version on disk', async ({ page }) => {
    const name = await conflict(page);
    await popup(page).locator('button[data-action=reload]').click();
    await expect(field(page, 'settings[title]')).toHaveValue('Theirs');
    await expect.poll(() => getCode(page)).toContain('<p>theirs</p>');
    expect(theme.read(`pages/${name}.htm`)).toContain('<p>theirs</p>');
  });

  test('CMS-53 conflict dialog: Save overwrites the version on disk with the editor content', async ({ page }) => {
    const name = await conflict(page);
    const response = handlerResponse(page, 'onSave');
    await popup(page).locator('button[data-action=save]').click();
    expect((await response).status()).toBe(200);
    expect(theme.read(`pages/${name}.htm`)).toContain('<p>mine</p>');
    expect(theme.read(`pages/${name}.htm`)).not.toContain('<p>theirs</p>');
  });

  test('CMS-54 conflict dialog: Cancel leaves the disk version and the unsaved edit in place', async ({ page }) => {
    const name = await conflict(page);
    await popup(page).locator('button[data-dismiss=popup].btn').click();
    await expect(popup(page)).toHaveCount(0);
    expect(theme.read(`pages/${name}.htm`)).toContain('<p>theirs</p>');
    expect(await getCode(page)).toBe('<p>mine</p>');
  });

  test('CMS-55 saving a template that was removed from disk reports it as not found and does not recreate it', async ({ page }) => {
    const name = await openSeededPage(page);
    fs.rmSync(theme.path(`pages/${name}.htm`));
    await setCode(page, '<p>ghost</p>');
    await expectSaveRejected(page, /not found/i);
    expect(theme.exists(`pages/${name}.htm`)).toBe(false);
  });

  test('CMS-56 saving after the edit theme changed is refused and neither theme is written', async ({ page, context }) => {
    const second = new DisposableTheme();
    const name = await openSeededPage(page);
    const before = theme.read(`pages/${name}.htm`);
    second.create();
    second.writePage(name, `/${name}`, '<p>second theme</p>');
    const secondBefore = second.read(`pages/${name}.htm`);
    const other = await context.newPage();
    try {
      await activateTheme(other, second.dir);
      await setCode(page, '<p>stale tab</p>');
      await expectSaveRejected(page, /doesn't belong to the theme being edited/);
      expect(theme.read(`pages/${name}.htm`)).toBe(before);
      expect(second.read(`pages/${name}.htm`)).toBe(secondBefore);
    }
    finally {
      await activateTheme(other, theme.dir);
      second.remove();
    }
  });

  test('CMS-57 unsaved changes are flagged and closing the tab asks before discarding them', async ({ page }) => {
    const name = await openSeededPage(page);
    const counter = page.locator('#layout-sidenav [data-menu-id="cms/pages"]');
    await expect.poll(() => getCode(page)).toContain('original'); // form controls are initialised
    await field(page, 'settings[title]').fill('Unsaved');
    await field(page, 'settings[title]').blur();
    await expect(counter).toHaveText('1');

    const close = page.locator('#cms-master-tabs .nav-tabs li.active[data-tab-id] .tab-close');
    let message = '';
    page.once('dialog', (d) => { message = d.message(); d.dismiss(); });
    await close.click();
    await expect.poll(() => message).not.toBe('');
    await expect(field(page, 'settings[title]')).toHaveValue('Unsaved');

    page.once('dialog', (d) => d.accept());
    await close.click();
    await expect(page.locator('#cms-master-tabs .nav-tabs li')).toHaveCount(0);
    expect(theme.read(`pages/${name}.htm`)).toContain(`title = "${name}"`);
  });
});

test.describe('CMS editor - components', () => {
  const chips = (page: Page) => pane(page).locator('.control-componentlist .layout-cell');

  async function pickTodo(page: Page) {
    await showSection(page, 'components');
    const list = panel(page, 'components');
    const todo = list.locator('[data-component]', { has: page.locator('input[data-component-name][value="demoTodo"]') });
    if (!(await todo.isVisible())) await list.getByRole('heading', { name: /Demo/ }).click();
    await todo.click();
  }

  test('CMS-58 add a component to a page: it is saved in the settings and renders on the page', async ({ page }) => {
    const name = await openSeededPage(page);
    await pickTodo(page);
    await expect(chips(page)).toHaveCount(1);
    await setCode(page, "{% component 'demoTodo' %}");
    await save(page);

    expect(theme.read(`pages/${name}.htm`)).toContain('[demoTodo]');
    const res = await visit(`/${name}`);
    expect(res.status).toBe(200);
    expect(res.body).toContain('To Do List');

    await page.reload();
    await showSection(page, 'pages');
    await openTemplate(page, 'pages', `${name}.htm`);
    await expect(chips(page)).toHaveCount(1);
    await expect(chips(page)).toContainText('demoTodo');
  });

  test('CMS-59 remove a component: its tag and settings section are dropped', async ({ page }) => {
    const name = uid('cmp');
    theme.write(`pages/${name}.htm`, `title = "${name}"\nurl = "/${name}"\n\n[demoTodo]\nmax = 10\n==\n<p>keep</p>\n{% component 'demoTodo' %}\n`);
    await openEditor(page, 'pages');
    await openTemplate(page, 'pages', `${name}.htm`);
    await expect(chips(page)).toHaveCount(1);
    await expect.poll(() => getCode(page)).toContain('demoTodo');
    await chips(page).hover();
    await chips(page).locator('a.remove').click();
    await expect(chips(page)).toHaveCount(0);
    await save(page);

    const saved = theme.read(`pages/${name}.htm`);
    expect(saved).not.toContain('demoTodo');
    expect(saved).toContain('<p>keep</p>');
    expect((await visit(`/${name}`)).body).not.toContain('To Do List');
  });

  test('CMS-60 choosing a component with no page, partial or layout open is refused', async ({ page }) => {
    await openEditor(page, 'components');
    let message = '';
    page.once('dialog', (d) => { message = d.message(); d.accept(); });
    await pickTodo(page);
    await expect.poll(() => message).toContain('Components can be added only to pages, partials and layouts');
    await expect(page.locator('#cms-master-tabs .control-componentlist')).toHaveCount(0);
  });

  test('CMS-61 a second copy gets a unique alias and reusing an alias is refused', async ({ page }) => {
    await openSeededPage(page);
    await pickTodo(page);
    await pickTodo(page);
    await expect(chips(page)).toHaveCount(2);
    await expect(chips(page).nth(0).locator('span.alias')).toHaveText('demoTodo');
    await expect(chips(page).nth(1).locator('span.alias')).toHaveText('demoTodo2');

    await chips(page).nth(1).locator('[data-inspectable]').click();
    const inspector = page.locator('.control-inspector');
    const alias = inspector.locator('tr[data-property="oc.alias"] input');
    await alias.fill('');
    await alias.pressSequentially('demoTodo'); // the inspector commits values on key events
    let message = '';
    page.once('dialog', (d) => { message = d.message(); d.accept(); });
    await inspector.locator('button.close').click();
    await expect.poll(() => message).toContain('The component alias "demoTodo" is already used.');
    await expect(inspector).toBeVisible(); // the inspector refuses to apply and stays open
    await expect(chips(page).nth(1).locator('span.alias')).toHaveText('demoTodo2');
  });

  test('CMS-62 Customize template replaces the component tag with default markup that still targets the component', async ({ page }) => {
    const name = await openSeededPage(page);
    await pickTodo(page);
    await setCode(page, "{% component 'demoTodo' %}");
    const lens = pane(page).locator('[data-field-name="markup"] .codelens-decoration a', { hasText: 'Customize template' });
    const response = handlerResponse(page, 'onExpandMarkupToken');
    await lens.click();
    expect((await response).status()).toBe(200);
    await expect.poll(() => getCode(page)).toContain('To Do List');
    expect(await getCode(page)).not.toContain('{% component');

    await save(page);
    const res = await visit(`/${name}`);
    expect(res.status).toBe(200);
    expect(res.body, 'the customised form must still post to the component handler').toContain('data-request="demoTodo::onAddItem"');
  });
});
