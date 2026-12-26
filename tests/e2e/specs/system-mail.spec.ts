import { test, expect, type Page } from '@playwright/test';
import { uid } from '../support/env';
import { button, confirmDialog, expectFlashError, expectFlashSuccess, mailLogOffset } from '../support/backend';
import { codeValue, containing, deleteRecord, field, openTab, resetToDefault, sentMail, setColor, typeCode } from '../support/system';

const lists = { templates: 'mailtemplates', layouts: 'maillayouts', partials: 'mailpartials' } as const;
type ListName = keyof typeof lists;

const listUrl = (list: ListName) => `/backend/system/mailtemplates/index/${list}`;
const rows = (page: Page) => page.locator('.tab-pane.active .control-list tbody tr');
const row = (page: Page, text: string) => rows(page).filter({ hasText: text });

async function search(page: Page, list: ListName, term: string) {
  const input = page.locator(`input[name="${list}ToolbarSearch[term]"]`);
  await input.fill(term);
  await input.press('Enter');
}

/** The list remembers its search term between visits, so clear it before reading the whole list. */
async function openList(page: Page, list: ListName) {
  await page.goto(listUrl(list));
  const input = page.locator(`input[name="${list}ToolbarSearch[term]"]`);
  if (await input.inputValue()) await search(page, list, '');
  await expect.poll(() => rows(page).count()).toBeGreaterThan(1);
}

async function openRecord(page: Page, list: ListName, code: string) {
  await page.goto(listUrl(list));
  await search(page, list, code);
  await row(page, code).first().locator('td').first().click();
  await expect(page).toHaveURL(new RegExp(`${lists[list]}/update/\\d+`));
}

/** Count records with exactly this code in a list. */
async function expectCount(page: Page, list: ListName, code: string, count: number) {
  await page.goto(listUrl(list));
  await search(page, list, code);
  if (count === 0) await expect(page.locator('.tab-pane.active .control-list')).toContainText('There are no records');
  else await expect(row(page, code)).toHaveCount(count);
}

interface Template { code: string; subject: string; description: string; html: string; text?: string; layout?: string }

async function fillTemplate(page: Page, t: Partial<Template>) {
  await page.goto('/backend/system/mailtemplates/create');
  if (t.layout) await page.locator('select[name="MailTemplate[layout]"]').selectOption({ label: t.layout }, { force: true });
  if (t.code) await page.locator('input[name="MailTemplate[code]"]').fill(t.code);
  if (t.subject) await page.locator('input[name="MailTemplate[subject]"]').fill(t.subject);
  if (t.description) await page.locator('textarea[name="MailTemplate[description]"]').fill(t.description);
  if (t.html) await typeCode(page, 'content_html', t.html);
  if (t.text) {
    await openTab(page, 'Plaintext');
    await page.locator('textarea[name="MailTemplate[content_text]"]').fill(t.text);
  }
}

interface Named { code: string; name: string; html: string }

async function fillNamed(page: Page, controller: 'maillayouts' | 'mailpartials', model: string, v: Partial<Named>) {
  await page.goto(`/backend/system/${controller}/create`);
  if (v.code) await page.locator(`input[name="${model}[code]"]`).fill(v.code);
  if (v.name) await page.locator(`input[name="${model}[name]"]`).fill(v.name);
  if (v.html) await typeCode(page, 'content_html', v.html);
}

async function create(page: Page) {
  await button(page, 'Create').click();
  await expectFlashSuccess(page);
  await expect(page).toHaveURL(/\/update\/\d+/);
}

async function createRejected(page: Page, message: RegExp) {
  await button(page, 'Create').click();
  await expectFlashError(page, message);
  await expect(page).toHaveURL(/\/create$/);
}

const newTemplate = (): Template => {
  const id = uid('tpl');
  return { code: `acme.mail::${id}`, subject: `Subject ${id}`, description: `Description ${id}`, html: `Body marker ${id}` };
};
const newNamed = (prefix: string): Named => {
  const id = uid(prefix);
  return { code: id, name: `Name ${id}`, html: `<p>Html ${id} {{ content|raw }}</p>` };
};

async function testSend(page: Page) {
  const offset = mailLogOffset();
  await button(page, 'Send test message').click();
  await confirmDialog(page);
  return offset;
}

test.describe('Mail templates', () => {
  test('MTP-01 create a template and see it in the list', async ({ page }) => {
    const t = newTemplate();
    await fillTemplate(page, t);
    await create(page);
    await page.reload();
    await expect(page.locator('input[name="MailTemplate[subject]"]')).toHaveValue(t.subject);
    await expect(codeValue(page, 'MailTemplate[content_html]')).toHaveValue(containing(t.html));
    await expectCount(page, 'templates', t.code, 1);
    await expect(row(page, t.code)).toContainText(t.subject);
  });

  for (const [id, key, label, message] of [
    ['MTP-02', 'code', 'code', /code field is required/i],
    ['MTP-03', 'subject', 'subject', /subject field is required/i],
    ['MTP-04', 'description', 'description', /description field is required/i],
    ['MTP-05', 'html', 'HTML content', /content html field is required/i],
  ] as const) {
    test(`${id} template without ${label} is rejected`, async ({ page }) => {
      const t = newTemplate();
      await fillTemplate(page, { ...t, [key]: key === 'html' ? '' : '   ' });
      await createRejected(page, message);
      await expectCount(page, 'templates', key === 'code' ? t.subject : t.code, 0);
    });
  }

  test('MTP-06 duplicate template code is rejected', async ({ page }) => {
    const t = newTemplate();
    await fillTemplate(page, t);
    await create(page);
    await fillTemplate(page, { ...t, subject: 'Second copy' });
    await createRejected(page, /code has already been taken/i);
    await expectCount(page, 'templates', t.code, 1);
    await expect(row(page, t.code)).toContainText(t.subject);
  });

  test('MTP-07 update a template and the change persists', async ({ page }) => {
    const t = newTemplate();
    await fillTemplate(page, t);
    await create(page);
    await page.locator('input[name="MailTemplate[subject]"]').fill(`${t.subject} edited`);
    await typeCode(page, 'content_html', 'Edited body text');
    await button(page, 'Save').click();
    await expectFlashSuccess(page);
    await page.reload();
    await expect(page.locator('input[name="MailTemplate[subject]"]')).toHaveValue(`${t.subject} edited`);
    await expect(codeValue(page, 'MailTemplate[content_html]')).toHaveValue('Edited body text');
  });

  test('MTP-08 clearing the subject on update is rejected and keeps the old value', async ({ page }) => {
    const t = newTemplate();
    await fillTemplate(page, t);
    await create(page);
    await page.locator('input[name="MailTemplate[subject]"]').fill('   ');
    await button(page, 'Save').click();
    await expectFlashError(page, /subject field is required/i);
    await page.reload();
    await expect(page.locator('input[name="MailTemplate[subject]"]')).toHaveValue(t.subject);
  });

  test('MTP-09 delete a custom template removes it from the list', async ({ page }) => {
    const t = newTemplate();
    await fillTemplate(page, t);
    await create(page);
    await deleteRecord(page);
    await expect(page).toHaveURL(/system\/mailtemplates(\/index.*)?$/);
    await expectCount(page, 'templates', t.code, 0);
  });

  test('MTP-10 search filters the template list by code, subject and description', async ({ page }) => {
    const t = newTemplate();
    await fillTemplate(page, t);
    await create(page);
    for (const term of [t.code, t.subject, t.description]) {
      await openList(page, 'templates');
      await expect(row(page, 'backend::mail.invite')).toHaveCount(1);
      await search(page, 'templates', term);
      await expect(rows(page)).toHaveCount(1);
      await expect(rows(page)).toContainText(t.code);
    }
    await search(page, 'templates', 'no-such-template-xyz');
    await expect(page.locator('.tab-pane.active .control-list')).toContainText('There are no records');
  });

  test('MTP-11 sort the template list by code in both directions', async ({ page }) => {
    await openList(page, 'templates');
    const codes = () => page.locator('.tab-pane.active td.list-cell-name-code').allInnerTexts().then((a) => a.map((s) => s.trim()));
    await expect(rows(page).first()).toBeVisible();
    const header = page.locator('.tab-pane.active th.list-cell-name-code');
    const initial = await header.getAttribute('class');
    await header.locator('a').click();
    await expect(header).not.toHaveClass(initial!);
    const first = await codes();
    const firstClass = await header.getAttribute('class');
    await header.locator('a').click();
    await expect(header).not.toHaveClass(firstClass!);
    const second = await codes();
    const sorted = [...first].sort((a, b) => a.localeCompare(b));
    expect([first, second]).toContainEqual(sorted);
    expect([first, second]).toContainEqual([...sorted].reverse());
  });

  test('MTP-12 send test message logs a mail with the template content to the current user', async ({ page }) => {
    const t = newTemplate();
    await fillTemplate(page, t);
    await create(page);
    const offset = await testSend(page);
    await expectFlashSuccess(page);
    await expect.poll(() => sentMail(offset)).toContain(`Subject: ${t.subject}`);
    expect(sentMail(offset)).toContain(t.html);
    expect(sentMail(offset)).toMatch(/^To: .*@/m);
  });

  test('MTP-13 test send of a template with a broken expression shows an error and sends nothing', async ({ page }) => {
    const t = newTemplate();
    await fillTemplate(page, { ...t, html: 'Hello {% if %}' });
    await create(page);
    const offset = await testSend(page);
    await expectFlashError(page);
    expect(sentMail(offset)).not.toContain(t.subject);
  });

  test('MTP-14 editing a system template marks it custom so the edit survives reload and is sent', async ({ page }) => {
    await openRecord(page, 'templates', 'backend::mail.restore');
    const subject = `Restore ${uid('sys')}`;
    await page.locator('input[name="MailTemplate[subject]"]').fill(subject);
    await button(page, 'Save').click();
    await expectFlashSuccess(page);
    await page.reload();
    await expect(page.locator('input[name="MailTemplate[subject]"]')).toHaveValue(subject);
    await expectCount(page, 'templates', subject, 1);
    await openRecord(page, 'templates', 'backend::mail.restore');
    const offset = await testSend(page);
    await expect.poll(() => sentMail(offset)).toContain(`Subject: ${subject}`);

    // Deleting the customised record restores the shipped template on the next list visit.
    await deleteRecord(page);
    await expect(page).toHaveURL(/system\/mailtemplates(\/index.*)?$/);
    await expectCount(page, 'templates', 'backend::mail.restore', 1);
    await expect(row(page, 'backend::mail.restore')).toContainText('Password Reset');
  });
});

test.describe('Mail layouts', () => {
  test('MLY-01 create a layout and see it in the list', async ({ page }) => {
    const l = newNamed('lay');
    await fillNamed(page, 'maillayouts', 'MailLayout', l);
    await create(page);
    await page.reload();
    await expect(page.locator('input[name="MailLayout[name]"]')).toHaveValue(l.name);
    await expect(codeValue(page, 'MailLayout[content_html]')).toHaveValue(containing(`Html ${l.code}`));
    await expectCount(page, 'layouts', l.code, 1);
    await expect(row(page, l.code)).toContainText(l.name);
  });

  for (const [id, key, label, message] of [
    ['MLY-02', 'code', 'code', /code field is required/i],
    ['MLY-03', 'name', 'name', /name field is required/i],
    ['MLY-04', 'html', 'HTML content', /content html field is required/i],
  ] as const) {
    test(`${id} layout without ${label} is rejected`, async ({ page }) => {
      const l = newNamed('lay');
      await fillNamed(page, 'maillayouts', 'MailLayout', { ...l, [key]: key === 'html' ? '' : '   ' });
      await createRejected(page, message);
      await expectCount(page, 'layouts', key === 'code' ? l.name : l.code, 0);
    });
  }

  test('MLY-05 duplicate layout code is rejected', async ({ page }) => {
    await fillNamed(page, 'maillayouts', 'MailLayout', { ...newNamed('lay'), code: 'default' });
    await createRejected(page, /code has already been taken/i);
    await expectCount(page, 'layouts', 'Default layout', 1);
  });

  test('MLY-06 update a layout and the change persists', async ({ page }) => {
    const l = newNamed('lay');
    await fillNamed(page, 'maillayouts', 'MailLayout', l);
    await create(page);
    await page.locator('input[name="MailLayout[name]"]').fill(`${l.name} edited`);
    await openTab(page, 'CSS');
    await typeCode(page, 'content_css', '.e2e-rule { color: red; }');
    await button(page, 'Save').click();
    await expectFlashSuccess(page);
    await page.reload();
    await expect(page.locator('input[name="MailLayout[name]"]')).toHaveValue(`${l.name} edited`);
    await openTab(page, 'CSS');
    await expect(codeValue(page, 'MailLayout[content_css]')).toHaveValue(containing('.e2e-rule { color: red; }'));
  });

  test('MLY-07 delete a custom layout removes it from the list', async ({ page }) => {
    const l = newNamed('lay');
    await fillNamed(page, 'maillayouts', 'MailLayout', l);
    await create(page);
    await deleteRecord(page);
    await expect(page).toHaveURL(/system\/mailtemplates/);
    await expectCount(page, 'layouts', l.code, 0);
  });

  test('MLY-08 a system layout has no delete action and can be reset to default', async ({ page }) => {
    await openRecord(page, 'layouts', 'system');
    await expect(page.locator('button[data-request="onDelete"]')).toHaveCount(0);
    const name = page.locator('input[name="MailLayout[name]"]');
    const original = await name.inputValue();
    await name.fill(`Changed ${uid()}`);
    await typeCode(page, 'content_html', '<p>Broken layout {{ content|raw }}</p>');
    await button(page, 'Save').click();
    await expectFlashSuccess(page);
    await page.reload();
    await expect(codeValue(page, 'MailLayout[content_html]')).toHaveValue(containing('Broken layout'));

    await resetToDefault(page);
    await expect(name).toHaveValue(original);
    await expect(codeValue(page, 'MailLayout[content_html]')).toHaveValue(containing('DOCTYPE'));
    await expect(codeValue(page, 'MailLayout[content_html]')).not.toHaveValue(containing('Broken layout'));
  });

  test('MLY-09 a template using a custom layout is sent wrapped in that layout', async ({ page }) => {
    const l = newNamed('lay');
    await fillNamed(page, 'maillayouts', 'MailLayout', l);
    await create(page);
    const t = newTemplate();
    await fillTemplate(page, { ...t, layout: l.name });
    await create(page);
    const offset = await testSend(page);
    await expectFlashSuccess(page);
    await expect.poll(() => sentMail(offset)).toContain(`Html ${l.code}`);
    expect(sentMail(offset)).toContain(t.html);
  });

  test('MLY-10 search filters the layout list', async ({ page }) => {
    await openList(page, 'layouts');
    await expect(row(page, 'System layout')).toHaveCount(1);
    await search(page, 'layouts', 'Default layout');
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText('default');
  });
});

test.describe('Mail partials', () => {
  test('MPT-01 create a partial and see it in the list', async ({ page }) => {
    const p = newNamed('prt');
    await fillNamed(page, 'mailpartials', 'MailPartial', p);
    await create(page);
    await page.reload();
    await expect(page.locator('input[name="MailPartial[name]"]')).toHaveValue(p.name);
    await expect(codeValue(page, 'MailPartial[content_html]')).toHaveValue(containing(`Html ${p.code}`));
    await expectCount(page, 'partials', p.code, 1);
    await expect(row(page, p.code)).toContainText(p.name);
  });

  for (const [id, key, label, message] of [
    ['MPT-02', 'code', 'code', /code field is required/i],
    ['MPT-03', 'name', 'name', /name field is required/i],
    ['MPT-04', 'html', 'HTML content', /content html field is required/i],
  ] as const) {
    test(`${id} partial without ${label} is rejected`, async ({ page }) => {
      const p = newNamed('prt');
      await fillNamed(page, 'mailpartials', 'MailPartial', { ...p, [key]: key === 'html' ? '' : '   ' });
      await createRejected(page, message);
      await expectCount(page, 'partials', key === 'code' ? p.name : p.code, 0);
    });
  }

  test('MPT-05 duplicate partial code is rejected', async ({ page }) => {
    const p = newNamed('prt');
    await fillNamed(page, 'mailpartials', 'MailPartial', { ...p, code: 'header' });
    await createRejected(page, /code has already been taken/i);
    await expectCount(page, 'partials', p.name, 0);
  });

  test('MPT-06 update a partial and delete it', async ({ page }) => {
    const p = newNamed('prt');
    await fillNamed(page, 'mailpartials', 'MailPartial', p);
    await create(page);
    await page.locator('input[name="MailPartial[name]"]').fill(`${p.name} edited`);
    await button(page, 'Save').click();
    await expectFlashSuccess(page);
    await page.reload();
    await expect(page.locator('input[name="MailPartial[name]"]')).toHaveValue(`${p.name} edited`);
    await deleteRecord(page);
    await expect(page).toHaveURL(/system\/mailtemplates/);
    await expectCount(page, 'partials', p.code, 0);
  });

  test('MPT-07 editing a system partial marks it custom so the edit survives reload', async ({ page }) => {
    await openRecord(page, 'partials', 'promotion');
    const name = `Promo ${uid('sys')}`;
    await page.locator('input[name="MailPartial[name]"]').fill(name);
    await typeCode(page, 'content_html', '<p>Customised promotion</p>');
    await button(page, 'Save').click();
    await expectFlashSuccess(page);
    await page.reload();
    await expect(page.locator('input[name="MailPartial[name]"]')).toHaveValue(name);
    await expect(codeValue(page, 'MailPartial[content_html]')).toHaveValue(containing('Customised promotion'));

    // Deleting the customised record restores the shipped partial on the next list visit.
    await deleteRecord(page);
    await expect(page).toHaveURL(/system\/mailtemplates/);
    await openRecord(page, 'partials', 'promotion');
    await expect(page.locator('input[name="MailPartial[name]"]')).toHaveValue('Promotion');
    await expect(codeValue(page, 'MailPartial[content_html]')).not.toHaveValue(containing('Customised promotion'));
  });

  test('MPT-08 a custom partial referenced by a template is rendered in the sent mail', async ({ page }) => {
    const p = newNamed('prt');
    const marker = `Partial output ${p.code}`;
    await fillNamed(page, 'mailpartials', 'MailPartial', { ...p, html: `<p>${marker}</p>` });
    await create(page);
    const t = newTemplate();
    await fillTemplate(page, { ...t, html: `{% partial '${p.code}' %}` });
    await create(page);
    const offset = await testSend(page);
    await expectFlashSuccess(page);
    await expect.poll(() => sentMail(offset)).toContain(marker);
  });

  test('MPT-09 search filters the partial list', async ({ page }) => {
    await openList(page, 'partials');
    await expect(row(page, 'footer')).toHaveCount(1);
    await search(page, 'partials', 'header');
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText('Header');
  });
});

test.describe('Mail brand', () => {
  const url = '/backend/system/mailbrandsettings';
  const stored = (page: Page, name: string) => page.locator(`input[name="MailBrandSetting[${name}]"]`);
  const preview = (page: Page) => page.locator('iframe[id$=mailPreviewContainer]');

  // Brand colours are global, so every case leaves the defaults behind.
  test.afterEach(async ({ page }) => {
    await page.goto(url);
    await resetToDefault(page);
  });

  test('MBR-01 the page shows a sample preview of a mail', async ({ page }) => {
    await page.goto(url);
    const body = page.frameLocator('iframe[id$=mailPreviewContainer]').locator('body');
    await expect(body).toContainText('This is a paragraph filled with Lorem Ipsum');
  });

  test('MBR-02 changing a colour updates the preview before saving', async ({ page }) => {
    await page.goto(url);
    await setColor(page, 'body_bg', '#123456');
    await expect(preview(page)).toHaveAttribute('srcdoc', /#123456/i);
    await page.reload();
    await expect(stored(page, 'body_bg')).toHaveValue(/#f5f8fa/i);
  });

  test('MBR-03 saved brand colours persist and are applied to sent mail', async ({ page }) => {
    await page.goto(url);
    await setColor(page, 'body_bg', '#123456');
    await expect(stored(page, 'body_bg')).toHaveValue(/#123456/i);
    await button(page, 'Save').click();
    await expectFlashSuccess(page);
    await page.reload();
    await expect(stored(page, 'body_bg')).toHaveValue(/#123456/i);
    await expect(preview(page)).toHaveAttribute('srcdoc', /#123456/i);

    const t = newTemplate();
    await fillTemplate(page, { ...t, layout: 'Default layout' });
    await create(page);
    const offset = await testSend(page);
    await expect.poll(() => sentMail(offset)).toContain(t.html);
    expect(sentMail(offset).toLowerCase()).toContain('#123456');
  });

  test('MBR-05 picking a colour in the palette updates the preview with that colour', async ({ page }) => {
    await page.goto(url);
    const input = field(page, 'body_bg').locator('.colorpicker-container input');
    await input.click();
    const palette = field(page, 'body_bg').locator('.pcr-palette');
    await expect(palette).toBeVisible();
    const box = await palette.boundingBox();
    if (!box) throw new Error('The colour palette has no size');
    // Mouse presses inside the picker keep the focus in the text box, so Tab is what closes the picker.
    await page.mouse.click(box.x + box.width * 0.8, box.y + box.height * 0.8);
    await input.press('Tab');
    const picked = (await stored(page, 'body_bg').inputValue()).toLowerCase();
    expect(picked).not.toBe('#f5f8fa');
    await expect(preview(page)).toHaveAttribute('srcdoc', new RegExp(picked, 'i'));
  });

  test('MBR-06 a typed colour confirmed with Enter updates the preview', async ({ page }) => {
    await page.goto(url);
    const input = field(page, 'body_bg').locator('.colorpicker-container input');
    await input.click();
    await input.press('Control+A');
    await input.pressSequentially('#2a6f97');
    await input.press('Enter');
    await expect(stored(page, 'body_bg')).toHaveValue(/#2a6f97/i);
    await expect(preview(page)).toHaveAttribute('srcdoc', /#2a6f97/i);
  });

  test('MBR-04 reset to default restores the default colours', async ({ page }) => {
    await page.goto(url);
    await setColor(page, 'body_bg', '#654321');
    await expect(stored(page, 'body_bg')).toHaveValue(/#654321/i);
    await button(page, 'Save').click();
    await expectFlashSuccess(page);
    await page.reload();
    await expect(stored(page, 'body_bg')).toHaveValue(/#654321/i);
    await resetToDefault(page);
    await expect(stored(page, 'body_bg')).toHaveValue(/#f5f8fa/i);
    await expect(preview(page)).not.toHaveAttribute('srcdoc', /#654321/i);
  });
});
