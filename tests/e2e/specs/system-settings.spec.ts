import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { srcRoot, uid } from '../support/env';
import { button, confirmDialog, expectFlashError, expectFlashSuccess, mailLogOffset } from '../support/backend';
import { clickAndConfirm, codeValue, containing, field, openTab, resetToDefault, saveAndReload, sentMail, setColor, settingsUrl, typeCode } from '../support/system';

const branding = settingsUrl('backend/branding');
const editor = settingsUrl('backend/editor');
const mail = settingsUrl('system/mail_settings');
const logs = settingsUrl('system/log_settings');

/** Settings are global, so every case that writes them restores the defaults afterwards. */
function restoreDefaults(url: string) {
  test.afterEach(async ({ page }) => {
    await page.goto(url);
    await resetToDefault(page);
  });
}

const item = (page: Page, label: string) =>
  page.locator('[data-control="sidenav-tree"] ul.top-level li li').filter({ has: page.locator('.header', { hasText: new RegExp(`^${label}$`) }) });

test.describe('Settings index', () => {
  test('SET-01 the settings index lists the system, mail and log settings pages', async ({ page }) => {
    await page.goto('/backend/system/settings');
    for (const label of ['Updates & Plugins', 'Customize back-end', 'Editor settings', 'Mail templates', 'Mail configuration', 'Mail branding', 'Log settings']) {
      await expect(item(page, label)).toBeVisible();
    }
    await item(page, 'Mail configuration').locator('a').click();
    await expect(page).toHaveURL(new RegExp(mail));
    await expect(page.locator('input[name="MailSetting[sender_name]"]')).toBeVisible();
  });

  test('SET-02 the search box filters settings items and clearing restores them', async ({ page }) => {
    await page.goto('/backend/system/settings');
    const search = page.locator('#settings-search-input');
    await search.pressSequentially('branding');
    await expect(item(page, 'Mail branding')).toBeVisible();
    await expect(item(page, 'Log settings')).toBeHidden();
    await expect(item(page, 'Editor settings')).toBeHidden();
    await search.fill('');
    await search.press('Backspace');
    await expect(item(page, 'Log settings')).toBeVisible();
    await expect(item(page, 'Editor settings')).toBeVisible();
  });

  test('SET-03 a search with no match hides every settings item', async ({ page }) => {
    await page.goto('/backend/system/settings');
    await expect(item(page, 'Log settings')).toBeVisible();
    await page.locator('#settings-search-input').pressSequentially('zzqqxx');
    await expect(page.locator('[data-control="sidenav-tree"] ul.top-level li li:visible')).toHaveCount(0);
  });

  test('SET-04 the personal settings page lists the account and preference items', async ({ page }) => {
    await page.goto('/backend/system/settings/mysettings');
    await expect(page.locator('body')).toContainText('My account');
    await expect(page.locator('body')).toContainText('Back-end preferences');
  });

  test('SET-05 an unknown settings page shows a not-found message', async ({ page }) => {
    await page.goto(settingsUrl('system/no_such_page'));
    await expect(page.locator('.flash-message.error')).toContainText('Unable to find the specified settings.');
    await expect(button(page, 'Save')).toHaveCount(0);
  });
});

test.describe('Backend branding settings', () => {
  restoreDefaults(branding);
  const name = (page: Page) => page.locator('input[name="BrandSetting[app_name]"]');
  const tagline = (page: Page) => page.locator('input[name="BrandSetting[app_tagline]"]');

  test('SET-06 saved app name and tagline appear in the backend title and sign-in page', async ({ page, browser }) => {
    const appName = `Brand ${uid()}`;
    const appTagline = `Tagline ${uid()}`;
    await page.goto(branding);
    await name(page).fill(appName);
    await tagline(page).fill(appTagline);
    await saveAndReload(page);
    await expect(name(page)).toHaveValue(appName);
    await expect(tagline(page)).toHaveValue(appTagline);
    await expect(page).toHaveTitle(new RegExp(`\\| ${appName}$`));

    const anon = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const signin = await anon.newPage();
    await signin.goto('/backend/backend/auth/signin');
    await expect(signin.locator('body')).toContainText(appName);
    await expect(signin.locator('body')).toContainText(appTagline);
    await anon.close();
  });

  for (const [id, label, input, message] of [
    ['SET-07', 'app name', name, /app name field is required/i],
    ['SET-08', 'app tagline', tagline, /app tagline field is required/i],
  ] as const) {
    test(`${id} an empty ${label} is rejected and the stored value is kept`, async ({ page }) => {
      await page.goto(branding);
      const before = await input(page).inputValue();
      await input(page).fill('');
      await button(page, 'Save').click();
      await expectFlashError(page, message);
      await page.reload();
      await expect(input(page)).toHaveValue(before);
    });
  }

  test('SET-09 menu style, primary colour and custom stylesheet persist and take effect', async ({ page }) => {
    await page.goto(branding);
    await openTab(page, 'Colors');
    await setColor(page, 'primary_color', '#123456');
    await openTab(page, 'Navigation');
    await page.getByText('Collapsed', { exact: true }).click();
    await openTab(page, 'Styles');
    await typeCode(page, 'custom_css', '.e2e-brand-rule { color: #abcdef; }');
    await saveAndReload(page);
    await expect(page.locator('input[name="BrandSetting[primary_color]"]')).toHaveValue(/#123456/i);
    await expect(page.locator('input[name="BrandSetting[menu_mode]"][value="collapse"]')).toBeChecked();
    await openTab(page, 'Styles');
    await expect(codeValue(page, 'BrandSetting[custom_css]')).toHaveValue(containing('.e2e-brand-rule'));
    await expect.poll(async () => (await page.locator('style').allTextContents()).join('')).toContain('.e2e-brand-rule');
    await expect(page.locator('#layout-mainmenu')).toHaveClass(/navbar-mode-collapse/);
  });

  test('SET-10 an uploaded logo is kept after saving and can be removed', async ({ page }) => {
    const png = fs.readFileSync(path.join(srcRoot, 'modules/backend/assets/images/favicon.png'));
    const file = `${uid('logo')}.png`;
    const logo = field(page, 'logo');
    await page.goto(branding);
    const chooser = page.waitForEvent('filechooser');
    await logo.locator('.upload-button').click();
    await (await chooser).setFiles({ name: file, mimeType: 'image/png', buffer: png });
    await expect(logo.locator('.upload-object.is-success')).toHaveCount(1);
    await saveAndReload(page);
    await expect(logo.locator('.upload-object')).toHaveCount(1);
    await expect(logo.locator('.upload-object')).toContainText(file);

    // Removing it also deletes the stored file, so nothing is left behind.
    await logo.locator('.upload-object').hover();
    await logo.locator('.upload-remove-button').click();
    await confirmDialog(page);
    await expect(logo.locator('.upload-object')).toHaveCount(0);
    await saveAndReload(page);
    await expect(logo.locator('.upload-object')).toHaveCount(0);
  });

  test('SET-11 reset to default restores the shipped branding', async ({ page }) => {
    await page.goto(branding);
    const original = await name(page).inputValue();
    await name(page).fill(`Temp ${uid()}`);
    await saveAndReload(page);
    await expect(name(page)).not.toHaveValue(original);
    await resetToDefault(page);
    await expect(name(page)).toHaveValue(original);
    await expect(page).toHaveTitle(new RegExp(`\\| ${original}$`));
  });
});

test.describe('Editor settings', () => {
  restoreDefaults(editor);
  const buttons = (page: Page) => page.locator('textarea[name="EditorSetting[html_toolbar_buttons]"]');
  const tags = (page: Page) => page.locator('textarea[name="EditorSetting[html_remove_tags]"]');
  const linkTable = (page: Page) => field(page, 'html_style_link');

  test('SET-12 toolbar buttons and tag lists persist after saving', async ({ page }) => {
    await page.goto(editor);
    await openTab(page, 'Markup Tags');
    await tags(page).fill('script, style, base, marquee');
    await openTab(page, 'Toolbar Options');
    await buttons(page).fill('bold, italic');
    await saveAndReload(page);
    await expect(tags(page)).toHaveValue('script, style, base, marquee');
    await expect(buttons(page)).toHaveValue('bold, italic');
  });

  test('SET-13 a toolbar preset button fills the toolbar field and is saved', async ({ page }) => {
    await page.goto(editor);
    await openTab(page, 'Toolbar Options');
    await expect(buttons(page)).toHaveValue('');
    await field(page, '_html_toolbar_buttons_presets').getByRole('button', { name: 'Minimal' }).click();
    await expect(buttons(page)).toHaveValue(/^paragraphFormat, bold, italic, underline/);
    await saveAndReload(page);
    await expect(buttons(page)).toHaveValue(/^paragraphFormat, bold, italic, underline/);
  });

  test('SET-14 a new link style row and custom stylesheet persist', async ({ page }) => {
    const label = `Label ${uid()}`;
    await page.goto(editor);
    await typeCode(page, 'html_custom_styles', '.e2e-editor-rule { color: #abcdef; }');
    await openTab(page, 'Markup Classes');
    const table = linkTable(page);
    await table.locator('a[data-cmd="record-add"]:visible').click();
    await expect(table.locator('table.data tr')).toHaveCount(3);
    const added = table.locator('table.data tr').filter({ hasNotText: /Green|Strong/ });
    await added.locator('td[data-column="class_label"]').click();
    await page.keyboard.type(label);
    await added.page().locator('[data-field-name="html_style_link"] td[data-column="class_name"]').last().click();
    await page.keyboard.type('e2e-link-class');
    await saveAndReload(page);
    await expect(codeValue(page, 'EditorSetting[html_custom_styles]')).toHaveValue(containing('.e2e-editor-rule'));
    await openTab(page, 'Markup Classes');
    await expect(linkTable(page).locator('table.data')).toContainText(label);
    await expect(linkTable(page).locator('table.data')).toContainText('e2e-link-class');
  });

  test('SET-15 reset to default restores the shipped editor settings', async ({ page }) => {
    await page.goto(editor);
    const original = await tags(page).inputValue();
    await openTab(page, 'Markup Tags');
    await tags(page).fill('marquee');
    await saveAndReload(page);
    await expect(tags(page)).toHaveValue('marquee');
    await resetToDefault(page);
    await expect(tags(page)).toHaveValue(original);
  });
});

test.describe('Mail configuration', () => {
  restoreDefaults(mail);
  const senderName = (page: Page) => page.locator('input[name="MailSetting[sender_name]"]');
  const senderEmail = (page: Page) => page.locator('input[name="MailSetting[sender_email]"]');
  const mode = (page: Page, value: string) => field(page, 'send_mode').locator(`li[data-value="${value}"]`);
  const sendTest = (page: Page) => clickAndConfirm(page, 'Send test message');

  test('SET-16 sender name and address persist after saving', async ({ page }) => {
    const sender = `Sender ${uid()}`;
    await page.goto(mail);
    await senderName(page).fill(sender);
    await senderEmail(page).fill('from@example.test');
    await saveAndReload(page);
    await expect(senderName(page)).toHaveValue(sender);
    await expect(senderEmail(page)).toHaveValue('from@example.test');
  });

  test('SET-17 save and close returns to the settings index', async ({ page }) => {
    await page.goto(mail);
    await button(page, 'Save and close').click();
    await expect(page).toHaveURL(/\/backend\/system\/settings$/);
    await expectFlashSuccess(page, /Mail configuration/);
  });

  for (const [id, label, input, value, message] of [
    ['SET-18', 'an empty sender name', senderName, '', /sender name field is required/i],
    ['SET-19', 'an empty sender address', senderEmail, '', /sender email field is required/i],
    ['SET-20', 'a malformed sender address', senderEmail, 'not-an-address', /sender email (field )?must be a valid email/i],
  ] as const) {
    test(`${id} ${label} is rejected and the stored value is kept`, async ({ page }) => {
      await page.goto(mail);
      const before = await input(page).inputValue();
      await input(page).fill(value);
      await button(page, 'Save').click();
      await expectFlashError(page, message);
      await page.reload();
      await expect(input(page)).toHaveValue(before);
    });
  }

  test('SET-21 failover mode with transports selected persists', async ({ page }) => {
    await page.goto(mail);
    await mode(page, 'failover').click();
    const chosen = field(page, 'failover_mailers').locator('.select2-selection__choice');
    await expect(chosen.first()).toBeVisible();
    const before = await chosen.evaluateAll((els) => els.map((el) => el.getAttribute('title')));
    await saveAndReload(page);
    await expect(mode(page, 'failover')).toHaveClass(/active/);
    await expect(chosen).toHaveCount(before.length);
  });

  test('SET-22 failover mode without any transport is rejected', async ({ page }) => {
    await page.goto(mail);
    await mode(page, 'failover').click();
    const box = field(page, 'failover_mailers');
    await box.locator('.select2-selection__clear').click();
    await expect(box.locator('.select2-selection__choice')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await button(page, 'Save').click();
    await expectFlashError(page, /failover transports to use field is required when mail method is failover/i);
    await page.reload();
    await expect(mode(page, 'log')).toHaveClass(/active/);
  });

  test('SET-23 SMTP and sendmail fields appear with their mode and SMTP values persist', async ({ page }) => {
    await page.goto(mail);
    const host = page.locator('input[name="MailSetting[smtp_address]"]');
    const user = page.locator('input[name="MailSetting[smtp_user]"]');
    const path = page.locator('input[name="MailSetting[sendmail_path]"]');
    await expect(host).toBeHidden();
    await mode(page, 'sendmail').click();
    await expect(path).toBeVisible();
    // Switching mode or authorization re-renders the credential fields over AJAX.
    const refreshed = () => page.waitForResponse((r) => r.request().headers()['x-winter-request-handler'] === 'form::onRefresh');
    let refresh = refreshed();
    await mode(page, 'smtp').click();
    await refresh;
    await expect(path).toBeHidden();
    await expect(host).toBeVisible();
    await expect(user).toHaveCount(0);
    refresh = refreshed();
    await field(page, 'smtp_authorization').locator('label').click();
    await refresh;
    await expect(user).toBeVisible();
    await host.fill('smtp.example.test');
    await page.locator('input[name="MailSetting[smtp_port]"]').fill('2525');
    await user.fill('mailer-user');
    await saveAndReload(page);
    await expect(mode(page, 'smtp')).toHaveClass(/active/);
    await expect(host).toHaveValue('smtp.example.test');
    await expect(page.locator('input[name="MailSetting[smtp_port]"]')).toHaveValue('2525');
    await expect(user).toHaveValue('mailer-user');
  });

  test('SET-24 send test message saves the form and logs a mail from the configured sender', async ({ page }) => {
    const sender = `Tester ${uid()}`;
    await page.goto(mail);
    await senderName(page).fill(sender);
    await senderEmail(page).fill('tester@example.test');
    const offset = mailLogOffset();
    await sendTest(page);
    // Soft: the delivery and persistence checks below must still run if the confirmation is wrong.
    await expect.soft(page.locator('.flash-message.success').filter({ hasText: /test message/i })).toBeVisible();
    await expect.poll(() => sentMail(offset)).toContain(`From: ${sender} <tester@example.test>`);
    await page.reload();
    await expect(senderName(page)).toHaveValue(sender);
  });

  test('SET-25 send test message with a malformed sender address shows the error and sends nothing', async ({ page }) => {
    const sender = `Invalid ${uid()}`;
    await page.goto(mail);
    await senderName(page).fill(sender);
    await senderEmail(page).fill('not-an-address');
    const offset = mailLogOffset();
    await sendTest(page);
    await expectFlashError(page, /valid email/i);
    await expect(page.locator('.flash-message.success')).toHaveCount(0);
    expect(sentMail(offset)).not.toContain(sender);
  });

  test('SET-26 send test message reports a delivery failure for an unreachable SMTP server', async ({ page }) => {
    await page.goto(mail);
    await mode(page, 'smtp').click();
    await page.locator('input[name="MailSetting[smtp_address]"]').fill('127.0.0.1');
    await page.locator('input[name="MailSetting[smtp_port]"]').fill('1'); // nothing listens here
    await sendTest(page);
    await expectFlashError(page, /127\.0\.0\.1/);
  });

  test('SET-27 reset to default restores the configured sender and mail method', async ({ page }) => {
    await page.goto(mail);
    const original = await senderName(page).inputValue();
    await senderName(page).fill(`Temp ${uid()}`);
    await mode(page, 'sendmail').click();
    await saveAndReload(page);
    await expect(mode(page, 'sendmail')).toHaveClass(/active/);
    await resetToDefault(page);
    await expect(senderName(page)).toHaveValue(original);
    await expect(mode(page, 'log')).toHaveClass(/active/);
  });
});

test.describe('Log settings', () => {
  restoreDefaults(logs);
  const box = (page: Page, name: string) => page.locator(`input[type="checkbox"][name="LogSetting[${name}]"]`);
  // Click the whole switch: which of its layers is on top depends on its current state.
  const toggle = (page: Page, name: string) => field(page, name).locator('.custom-switch').click();

  test('SET-28 enabling request logging persists and adds the request log to the settings list', async ({ page }) => {
    // Precondition: default log settings (request logging off); other specs may have changed them.
    await page.goto(logs);
    await resetToDefault(page);
    await page.goto('/backend/system/settings');
    await expect(item(page, 'Event log')).toBeVisible();
    await expect(item(page, 'Request log')).toHaveCount(0);
    await page.goto(logs);
    await toggle(page, 'log_requests');
    await saveAndReload(page);
    await expect(box(page, 'log_requests')).toBeChecked();
    await page.goto('/backend/system/settings');
    await expect(item(page, 'Request log')).toBeVisible();
  });

  test('SET-29 disabling event logging persists and removes the event log from the settings list', async ({ page }) => {
    await page.goto(logs);
    await expect(box(page, 'log_events')).toBeChecked();
    await toggle(page, 'log_events');
    await saveAndReload(page);
    await expect(box(page, 'log_events')).not.toBeChecked();
    await page.goto('/backend/system/settings');
    await expect(item(page, 'Log settings')).toBeVisible();
    await expect(item(page, 'Event log')).toHaveCount(0);
  });

  test('SET-30 reset to default restores the default log switches', async ({ page }) => {
    await page.goto(logs);
    await toggle(page, 'log_theme');
    await toggle(page, 'log_events');
    await saveAndReload(page);
    await expect(box(page, 'log_theme')).toBeChecked();
    await resetToDefault(page);
    await expect(box(page, 'log_theme')).not.toBeChecked();
    await expect(box(page, 'log_events')).toBeChecked();
    await expect(box(page, 'log_requests')).not.toBeChecked();
  });
});

test.describe('Updates and plugins (local only)', () => {
  const manage = '/backend/system/updates/manage';
  const demoRow = (page: Page) => page.locator('.control-list tbody tr').filter({ hasText: 'Winter.Demo' });
  const enabled = (page: Page) => demoRow(page).locator('input[name^="disable_"]');
  const unfrozen = (page: Page) => demoRow(page).locator('input[name^="freeze_"]');
  const disabledCount = (page: Page) => page.locator('.scoreboard-item', { hasText: 'Plugins' }).locator('.description');

  async function bulk(page: Page, action: string) {
    await page.goto(manage);
    await demoRow(page).getByText('Winter.Demo').click(); // the row click ticks its checkbox
    await page.locator('#plugin-toolbar button[data-primary-button]').click();
    await page.locator('.dropdown-menu a:visible', { hasText: action }).click();
    await confirmDialog(page);
    await expectFlashSuccess(page);
    await page.reload();
  }

  test('UPD-01 the updates page lists the installed Demo plugin', async ({ page }) => {
    await page.goto('/backend/system/updates');
    const row = page.locator('.control-list tbody tr').filter({ hasText: 'Winter Demo' });
    await expect(row).toContainText('1.0.1');
    await expect(disabledCount(page)).toContainText('0');
  });

  test('UPD-02 plugin details show version, author and changelog', async ({ page }) => {
    await page.goto('/backend/system/updates');
    await page.locator('.control-list tbody tr').filter({ hasText: 'Winter Demo' }).locator('td').first().click();
    await expect(page).toHaveURL(/updates\/details\/winter-demo/);
    await expect(page.locator('.scoreboard')).toContainText('1.0.1');
    await expect(page.locator('.scoreboard')).toContainText('Alexey Bobkov');
    await openTab(page, 'Changelog');
    await expect(page.locator('.tab-pane.active')).toContainText('First version of Demo');
  });

  test('UPD-03 details of an unknown plugin report that it was not found', async ({ page }) => {
    const res = await page.goto('/backend/system/updates/details/acme-missing');
    expect(res?.status()).toBeLessThan(500);
    await expect(page.locator('.flash-message.error')).toContainText('Plugin not found');
  });

  test('UPD-04 disable and enable a plugin through the bulk actions', async ({ page }) => {
    await bulk(page, 'Disable Plugins');
    await expect(enabled(page)).not.toBeChecked();
    await page.goto('/backend/system/updates');
    await expect(disabledCount(page)).toContainText('1');
    await bulk(page, 'Enable Plugins');
    await expect(enabled(page)).toBeChecked();
    await page.goto('/backend/system/updates');
    await expect(disabledCount(page)).toContainText('0');
  });

  test('UPD-05 freeze and unfreeze plugin updates through the bulk actions', async ({ page }) => {
    await bulk(page, 'Disable Updates');
    await expect(unfrozen(page)).not.toBeChecked();
    await bulk(page, 'Enable Updates');
    await expect(unfrozen(page)).toBeChecked();
  });

  test('UPD-06 the enabled switch on a plugin row disables and re-enables it', async ({ page }) => {
    await page.goto(manage);
    const toggle = () => demoRow(page).locator('label.custom-switch[data-check^="wn-disable"]').click();
    await expect(enabled(page)).toBeChecked();
    await toggle();
    await expectFlashSuccess(page);
    await page.reload();
    await expect(enabled(page)).not.toBeChecked();
    await toggle();
    await expectFlashSuccess(page);
    await page.reload();
    await expect(enabled(page)).toBeChecked();
  });

  test('UPD-07 bulk action controls stay disabled until a plugin is selected', async ({ page }) => {
    await page.goto(manage);
    const actions = page.locator('#plugin-toolbar button[data-primary-button]');
    await expect(actions).toBeDisabled();
    await demoRow(page).getByText('Winter.Demo').click(); // the row click ticks its checkbox
    await expect(actions).toBeEnabled();
  });
});
