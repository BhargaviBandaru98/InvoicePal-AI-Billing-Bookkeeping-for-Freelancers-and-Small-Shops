import { expect, type Page } from '@playwright/test';

/** Flutter web draws on a canvas; switching on its accessibility tree gives the controls roles and labels. */
export async function enableSemantics(page: Page): Promise<void> {
  await page.waitForSelector('flt-semantics-placeholder', { state: 'attached', timeout: 60_000 });
  await page.evaluate(() => (document.querySelector('flt-semantics-placeholder') as HTMLElement | null)?.click());
}

/**
 * Click the field, then type, as a person does. Flutter moves focus to its own input a moment after the click, and
 * keys sent before that are lost (seen in CI: "Hyderabad" arrived as "derabad"), so check the field and type again.
 */
export async function type(page: Page, name: string, text: string): Promise<void> {
  const field = page.getByRole('textbox', { name, exact: true }).last();
  await expect(async () => {
    await field.click();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type(text);
    await expect(field).toHaveValue(text, { timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
}

/** Opens a dropdown and picks an entry, scrolling the menu until the entry is drawn. */
export async function choose(page: Page, dropdown: string, entry: string): Promise<void> {
  await page.getByRole('button', { name: dropdown }).last().click();
  const menu = page.getByRole('menu');
  const item = menu.getByRole('menuitem', { name: entry, exact: true });
  for (let i = 0; i < 30 && !(await item.isVisible()); i++) {
    const box = await menu.boundingBox();
    if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 200);
    await page.waitForTimeout(100);
  }
  await item.click();
}

/** The open sheet or dialog (Flutter labels it as a region named "Dialog"). */
export const dialog = (page: Page) => page.getByRole('region', { name: 'Dialog' }).last();

/** The open confirmation box (an AlertDialog). */
export const alert = (page: Page) => page.getByRole('alertdialog').last();

/** Prints the accessibility tree; for working out a new screen. */
export async function dump(page: Page, label: string): Promise<void> {
  process.stdout.write(`\n==== ${label} ${page.url()}\n${await page.locator('body').ariaSnapshot()}\n`);
}
