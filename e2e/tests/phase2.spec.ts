import { readFileSync } from 'node:fs';

import { expect, test, type Page } from '@playwright/test';

import { alert, choose, dialog, enableSemantics, type } from './flutter.ts';

// One new shop goes through the main flows in order (D16): set up, masters, bill, share, payments, ledger,
// dashboard, expenses (one with a photo), reports, its data. The bill: 1 kg rice at ₹60.50 including 5% GST, same state →
// total ₹61.00 after round-off.
test.describe.configure({ mode: 'serial' });

let page: Page;
const owner = `owner-${Date.now()}@example.com`;
/** The customer's invoice page, from the share step. */
let invoiceUrl = '';

test.beforeAll(async ({ browser }) => {
  // Copy link writes to the clipboard, which the test reads back.
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  page = await context.newPage();
});

test.afterAll(async () => {
  await page.close();
});

test('signs in with Google and sets up the business', async () => {
  await page.goto('/');
  await enableSemantics(page);
  const popupOpens = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  const popup = await popupOpens;
  // The Auth emulator's own sign-in page. A click before its script is ready does nothing (seen in CI, where
  // the emulator starts empty), so click until the new-account form shows.
  await popup.waitForLoadState('load');
  await expect(async () => {
    await popup.getByRole('button', { name: 'Add new account' }).click({ timeout: 2_000 });
    await expect(popup.getByRole('textbox').first()).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await popup.getByRole('textbox').first().fill(owner);
  await popup.getByRole('textbox').nth(1).fill('E2E Owner');
  await popup.getByRole('button', { name: 'Sign in with Google.com' }).click();

  await expect(page.getByText('Step 1 of 3')).toBeVisible({ timeout: 60_000 });
  await type(page, 'Business name', 'E2E Kirana');
  await type(page, 'Address', '1 Market Road');
  await type(page, 'City or town', 'Hyderabad');
  await type(page, 'PIN code', '500001');
  await choose(page, 'State', 'Telangana');
  await page.getByRole('button', { name: 'Next' }).click();

  await expect(page.getByText('Step 2 of 3')).toBeVisible();
  await page.getByRole('radio', { name: /Yes, I charge GST/ }).click();
  await type(page, 'GSTIN', '36AAAAA1111A1ZX');
  await page.getByRole('button', { name: 'Next' }).click();

  await expect(page.getByText('Step 3 of 3')).toBeVisible();
  await type(page, 'Your WhatsApp number', '9876543210');
  await page.getByRole('checkbox', { name: 'I agree to the Terms of use and Privacy policy' }).click();
  await page.getByRole('button', { name: 'Start billing' }).click();

  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByText('No invoices yet')).toBeVisible();
});

test('adds a customer and an item', async () => {
  await page.getByRole('button', { name: 'Customers', exact: true }).click();
  await page.getByRole('button', { name: 'Add customer' }).click();
  await type(page, 'Customer name', 'Ravi E2E');
  await type(page, 'WhatsApp number (optional)', '9123456789');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Ravi E2E')).toBeVisible();

  await page.getByRole('button', { name: 'Items', exact: true }).click();
  await page.getByRole('button', { name: 'Add item' }).click();
  await type(page, 'Item name', 'Sona Masoori Rice');
  await type(page, 'HSN/SAC code (optional)', '1006');
  await choose(page, 'Unit', 'kg');
  await type(page, 'Price (₹)', '60.50');
  await page.getByRole('checkbox', { name: '5%' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Sona Masoori Rice')).toBeVisible();
});

test('makes, issues and shares a bill', async () => {
  await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
  await page.getByRole('button', { name: /^Type a bill/ }).click();
  // The sheet asks how to make the bill; typing offers one line or the full form.
  await dialog(page).getByRole('button', { name: /^Type a bill/ }).click();
  await page.getByRole('button', { name: 'Fill in the full form' }).click();
  await page.getByRole('button', { name: /^Choose customer/ }).click();
  await dialog(page).getByRole('button', { name: /^Ravi E2E/ }).click();
  await page.getByRole('button', { name: 'Add item' }).click();
  await dialog(page).getByRole('button', { name: /^Sona Masoori Rice/ }).click();
  await expect(page.getByText('₹61.00').first()).toBeVisible();
  await page.getByRole('button', { name: 'Confirm and issue' }).click();
  await alert(page).getByRole('button', { name: 'Confirm and issue' }).click();
  await expect(page.getByText('INV/2026-27/0001').first()).toBeVisible();
  await expect(page.getByText('Due', { exact: true })).toBeVisible();
  // Its reminders are planned (D25); the first is the day before it is due, so nothing is waiting to be sent.
  await expect(page.getByText('1 day before')).toBeVisible();
  await expect(page.getByText('7 days after')).toBeVisible();
  await expect(page.getByText('Send or skip')).toBeHidden();

  const shared = page.waitForResponse((r) => r.url().endsWith('/share') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Share' }).click();
  const response = await shared;
  expect(response.status()).toBe(200);
  const link = (await response.json()) as { url: string; message: string; whatsappUrl: string };
  expect(link.message).toContain('INV/2026-27/0001');
  expect(link.message.endsWith(link.url)).toBe(true);
  // To the customer's own WhatsApp number.
  expect(link.whatsappUrl).toMatch(/^https:\/\/wa\.me\/919123456789\?text=/);
  await alert(page).getByRole('button', { name: 'Copy link' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(link.url);
  await alert(page).getByRole('button', { name: 'Close' }).click();
  invoiceUrl = link.url;

  // What the customer sees.
  const customer = await page.context().newPage();
  await customer.goto(invoiceUrl);
  await expect(customer.getByText('INV/2026-27/0001').first()).toBeVisible();
  await expect(customer.getByText('Amount due')).toBeVisible();
  await customer.close();

  // The worker makes the PDF; until then the link answers 202.
  const pdf = new URL(invoiceUrl);
  pdf.pathname += '/pdf';
  await expect
    .poll(async () => (await page.request.get(pdf.href)).status(), { timeout: 60_000, intervals: [1000] })
    .toBe(200);
  const file = await page.request.get(pdf.href);
  expect(file.headers()['content-type']).toContain('application/pdf');
  expect((await file.body()).subarray(0, 5).toString()).toBe('%PDF-');
});

test('records a part payment, then the rest', async () => {
  await page.getByRole('button', { name: 'Record payment' }).click();
  await type(page, 'Amount (₹)', '20');
  await alert(page).getByRole('checkbox', { name: 'UPI' }).click();
  await alert(page).getByRole('button', { name: 'Save' }).click();
  // Flutter also writes the message for screen readers for a moment, so there can be two.
  await expect(page.getByText('Payment saved').first()).toBeVisible();
  await expect(page.getByText('Part paid', { exact: true })).toBeVisible();
  await expect(page.getByText('Paid ₹20.00')).toBeVisible();
  await expect(page.getByText('Left to pay ₹41.00')).toBeVisible();

  // The customer's page shows the payment too.
  const customer = await page.context().newPage();
  await customer.goto(invoiceUrl);
  await expect(customer.getByText('Amount paid')).toBeVisible();
  await customer.close();

  await page.getByRole('button', { name: 'Record payment' }).click();
  await type(page, 'Amount (₹)', '41');
  await alert(page).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Paid', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Record payment' })).toBeHidden();
  // A paid bill has no reminders left (FR-4.4).
  await expect(page.getByText('1 day before')).toBeHidden();
});

test('keeps the udhaar ledger and the dashboard right', async () => {
  await page.getByRole('button', { name: 'Customers', exact: true }).click();
  await page.getByText('Ravi E2E').first().click();
  await expect(page.getByText('Ledger', { exact: true })).toBeVisible();
  await expect(page.getByText('Nothing due')).toBeVisible();

  await page.getByRole('button', { name: 'Add udhaar' }).click();
  await type(page, 'Amount (₹)', '15');
  await type(page, 'What was it for?', 'Sugar 1 kg');
  await alert(page).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Owes ₹15.00')).toBeVisible();

  const statement = page.waitForResponse((r) => r.url().endsWith('/statement') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Share statement' }).click();
  const message = ((await (await statement).json()) as { message: string }).message;
  expect(message).toContain('₹15.00');
  await alert(page).getByRole('button', { name: 'Close' }).click();

  // The dashboard tab still has the bill open from earlier; tabs keep their own history.
  await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
  await page.getByRole('button', { name: 'Back' }).click();
  // Each card reads as one text. Money due is the udhaar left; the bill is paid.
  await expect(page.getByText("Today's sales ₹61.00 Bills: 1", { exact: true })).toBeVisible();
  await expect(page.getByText('Money due ₹15.00', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Recent invoices INV/2026-27/0001 Ravi E2E · ₹61.00 Paid' })).toBeVisible();
});

test('keeps the expense log and remembers the vendor (F6)', async () => {
  await page.getByRole('button', { name: 'Expenses', exact: true }).click();
  await expect(page.getByText('No expenses this month')).toBeVisible();
  await page.getByRole('button', { name: 'Add expense' }).click();
  await type(page, 'Amount paid, with GST (₹)', '1050');
  await type(page, 'Paid to (optional)', 'Sri Traders');
  await page.getByRole('checkbox', { name: 'Stock purchase' }).click();
  await type(page, 'GST in this amount (optional)', '50');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('group', { name: /₹1,050\.00\s+GST included: ₹50\.00/ })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Stock purchase · ₹1,050.00' })).toBeVisible();

  await page.getByRole('button', { name: 'Add expense' }).click();
  await type(page, 'Paid to (optional)', 'sri traders');
  await expect(page.getByRole('group', { name: /Same as the last time you paid them/ })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Stock purchase' }).last()).toBeChecked();
  await page.getByRole('button', { name: 'Cancel' }).click();
});

test('snaps a purchase bill and keeps its photo with the expense (F6, D30)', async () => {
  await page.getByRole('button', { name: 'Snap a bill' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose photo' }).click();
  // No model reads photos here (services.ts), so the owner fills in the form.
  await (await chooser).setFiles('../apps/app/web/icons/Icon-192.png');
  await expect(page.getByText('We could not read this bill')).toBeVisible({ timeout: 60_000 });
  await type(page, 'Amount paid, with GST (₹)', '80');
  await type(page, 'Paid to (optional)', 'Auto Anna');
  await page.getByRole('checkbox', { name: 'Transport' }).click();
  await page.getByRole('button', { name: 'Save' }).click();

  await page.getByRole('button', { name: /Auto Anna/ }).click();
  const photo = page.waitForResponse(/\/v1\/captures\/[0-9a-f]{24}\/photo$/);
  await page.getByRole('button', { name: 'See the bill photo' }).click();
  expect((await photo).headers()['content-type']).toMatch(/^image\//);
  await expect(page.getByRole('img', { name: 'See the bill photo' })).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
});

test('adds up the month, saves it for the CA and lists the top sellers (F7, FR-9.3, D33)', async () => {
  await page.getByRole('button', { name: 'Reports', exact: true }).click();
  // ₹57.62 sold, and ₹1,000 and ₹80 spent, all before GST. The card reads as one text.
  await expect(
    page.getByText(/Sales before GST\s+₹57\.62\s+Bills: 1\s+Expenses before GST\s+₹1,080\.00\s+Loss\s+₹1,022\.38/),
  ).toBeVisible();
  await expect(page.getByRole('group', { name: /Top sellers\s+1\s+Sona Masoori Rice\s+1 kg\s+₹57\.62/ })).toBeVisible();

  const saves = async (button: string) => {
    const download = page.waitForEvent('download', { timeout: 60_000 });
    await page.getByRole('button', { name: button }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^monthly-summary-\d{4}-\d{2}\.(csv|pdf)$/);
    return readFileSync(await file.path());
  };
  expect((await saves('Save CSV (Excel)')).toString('utf8')).toContain('1022.38');
  // The worker makes the PDF; the page waits for it.
  expect((await saves('Save PDF')).subarray(0, 5).toString()).toBe('%PDF-');

  // The shop's month can start on another day (D34).
  await page.getByRole('button', { name: 'Month starts on day 1' }).click();
  await choose(page, 'Day of the month', '2');
  await alert(page).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Month starts on day 2' })).toBeVisible();
  await expect(page.getByText(/^02-\d{2}-\d{4} – 01-\d{2}-\d{4}$/)).toBeVisible();
});

test('downloads all the data, asks to delete the account, and keeps it after all (D36)', async () => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const choice = page.getByRole('checkbox', { name: '10 years' });
  await choice.click();
  await expect(choice).toBeChecked();

  const download = page.waitForEvent('download', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Download my data' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^invoicepal-\d{4}-\d{2}-\d{2}\.zip$/);
  // File names are stored as they are in a ZIP.
  const copy = readFileSync(await file.path()).toString('latin1');
  for (const name of [/bills\/INV-\d{4}-\d{2}-0001\.html/, /expenses\.csv/, /purchase-bills\/\d{4}-\d{2}-\d{2}-[0-9a-f]{24}\.png/]) {
    expect(name.test(copy), String(name)).toBe(true);
  }

  await page.getByRole('button', { name: 'Delete my account' }).click();
  await alert(page).getByRole('button', { name: 'Delete my account' }).click();
  // The card reads as one text.
  await expect(page.getByRole('group', { name: /Your account will be deleted on \d{2}-\d{2}-\d{4}/ }).last()).toBeVisible();
  await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
  await page.getByRole('button', { name: 'Keep my account' }).click();
  await expect(page.getByRole('button', { name: 'Keep my account' })).toHaveCount(0);
});
