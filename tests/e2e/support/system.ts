import { expect, type Page } from '@playwright/test';
import { button, confirmDialog, expectFlashSuccess, mailLogSince } from './backend';

export const field = (page: Page, name: string) => page.locator(`[data-field-name="${name}"]`);

/**
 * Replace the content of a code field by typing into it. Code editors are Monaco,
 * the markdown editor (mail template HTML) is Ace.
 */
export async function typeCode(page: Page, fieldName: string, text: string) {
  const content = field(page, fieldName).locator('.monaco-editor .view-lines, .ace_content');
  await content.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Delete');
  await page.keyboard.insertText(text);
}

/** The form value behind a code editor, which is what gets submitted and reloaded. */
export const codeValue = (page: Page, inputName: string) => page.locator(`[name="${inputName}"]`);

/** Match a literal substring of a field value. */
export const containing = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

/** Outgoing mail written by the log driver, with quoted-printable soft breaks removed. */
export const sentMail = (offset: number) => mailLogSince(offset).replace(/=\r?\n/g, '').replace(/=3D/g, '=');

/** Click a toolbar button that asks for confirmation and accept it. */
export async function clickAndConfirm(page: Page, label: string) {
  await button(page, label).click();
  await confirmDialog(page);
}

export async function deleteRecord(page: Page) {
  await page.locator('button[data-request="onDelete"]').click();
  await confirmDialog(page);
}

/** Save a form that stays on the same page, then reload so assertions read persisted values. */
export async function saveAndReload(page: Page) {
  await button(page, 'Save').click();
  await expectFlashSuccess(page);
  await page.reload();
}

export const settingsUrl = (path: string) => `/backend/system/settings/update/winter/${path}`;

export async function resetToDefault(page: Page) {
  await clickAndConfirm(page, 'Reset to default');
  await expectFlashSuccess(page, /reset complete/i);
}

export async function openTab(page: Page, name: string) {
  const tab = page.locator('.nav-tabs a').filter({ hasText: new RegExp(`^\\s*${name}\\s*$`) });
  await tab.click();
  await expect(tab.locator('xpath=..')).toHaveClass(/active/);
}

/** Type a colour into a colour picker and leave the field, which is what commits it. */
export async function setColor(page: Page, fieldName: string, hex: string) {
  const input = field(page, fieldName).locator('.colorpicker-container input');
  await input.click();
  await input.press('Control+A');
  await input.pressSequentially(hex);
  await input.press('Tab');
}
