import { pino } from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { createApp } from '../../src/http/app.js';
import { hideLinkToken } from '../../src/http/public.js';
import type { RateLimiter } from '../../src/http/rate-limit.js';
import {
  fakeAccounts,
  memoryFiles,
  memoryInvoices,
  memoryStores,
  memoryPdfQueue,
  testGstin,
  validSetup,
} from '../fakes.js';

const logger = pino({ level: 'silent' });
const as = (uid: string) => ({ Authorization: `Bearer valid:${uid}` });

let app: Express;
let queue: ReturnType<typeof memoryPdfQueue>;
let files: ReturnType<typeof memoryFiles>;
let invoices: ReturnType<typeof memoryInvoices>;
let stores: ReturnType<typeof memoryStores>;
let rateLimit: RateLimiter;
let keys = 0;

beforeEach(async () => {
  stores = memoryStores();
  queue = memoryPdfQueue();
  files = memoryFiles();
  invoices = stores.invoices;
  rateLimit = async () => 0;
  app = createApp({
    logger,
    version: 'test',
    checks: [],
    accounts: fakeAccounts({ rateLimit: (...args) => rateLimit(...args) }),
    ...stores,
    pdfQueue: queue,
    files,
    publicBaseUrl: 'https://bills.test',
    now: () => new Date('2026-12-11T05:00:00Z'),
  });
  // Regular GST shop in Telangana that bills in Telugu.
  await request(app).post('/v1/business').set(as('a')).send(validSetup());
});

const line = (over: Record<string, unknown> = {}) => ({
  itemId: null,
  name: 'Rice <b>',
  hsnSac: '1006',
  unit: 'KGS',
  qty: 2000,
  ratePaise: 10000,
  rateIncludesTax: false,
  gstRate: 1800,
  discount: null,
  ...over,
});

/** A bill of a customer, left unpaid; with customerId null a walk-in sale, paid now (D40). */
async function issued(over: Record<string, unknown> = {}) {
  if (!('customerId' in over)) {
    over = { ...over, customerId: (await addCustomer({ name: 'Asha', stateCode: '36', language: 'te' })).id };
  }
  const created = await request(app)
    .post('/v1/invoices')
    .set(as('a'))
    .set('Idempotency-Key', `share-key-${String(++keys).padStart(8, '0')}`)
    .send({ customerId: null, dueDate: '2026-12-18', notes: null, lines: [line()], ...over });
  expect(created.status).toBe(201);
  // A walk-in bill is paid now (D40).
  const paidNow = (over['customerId'] ?? null) === null ? { paidNow: { mode: 'cash' } } : {};
  const res = await request(app).post(`/v1/invoices/${created.body.id}/issue`).set(as('a')).send(paidNow);
  return res;
}

const addCustomer = async (body: object) =>
  (await request(app).post('/v1/customers').set(as('a')).send({ whatsapp: '9000000001', ...body })).body as { id: string };

const share = (id: string, language: string | null = null) =>
  request(app).post(`/v1/invoices/${id}/share`).set(as('a')).send({ language });

const tokenOf = (url: string) => url.split('/i/')[1]?.split('?')[0] ?? '';

describe('Issue: language and PDF (D14)', () => {
  it("copies the shop's bill language for a walk-in sale and asks for its PDF", async () => {
    const res = await issued({ customerId: null });
    expect(res.status).toBe(200);
    expect(res.body.language).toBe('te');
    expect(res.body.status).toBe('paid');
    expect(queue.requests).toEqual([
      { businessId: expect.any(String), invoiceId: res.body.id, state: `paid-${res.body.totals.totalPaise}`, language: 'te' },
    ]);
  });

  it("copies the customer's preferred language", async () => {
    const customer = await addCustomer({ name: 'Ravi', stateCode: '36', language: 'hi' });
    const res = await issued({ customerId: customer.id });
    expect(res.body.language).toBe('hi');
    expect(queue.requests.at(-1)?.language).toBe('hi');
  });

  it('asks for a PDF with the Cancelled stamp after a cancel', async () => {
    const res = await issued();
    await request(app).post(`/v1/invoices/${res.body.id}/cancel`).set(as('a')).send({ reason: null });
    expect(queue.requests.at(-1)).toMatchObject({ invoiceId: res.body.id, state: 'cancelled-0', language: 'te' });
  });
});

describe('Rule 46(e): Rs 50,000 to a buyer without a GSTIN', () => {
  // 1 kg at Rs 50,000: taxable value exactly Rs 50,000.
  const big = { lines: [line({ qty: 1000, ratePaise: 5_000_000 })] };

  it('refuses a walk-in sale', async () => {
    const res = await issued({ ...big, customerId: null });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('customerId');
  });

  it('refuses a customer with no address and no GSTIN', async () => {
    const customer = await addCustomer({ name: 'Ravi', stateCode: '36' });
    expect((await issued({ ...big, customerId: customer.id })).status).toBe(400);
  });

  it('allows a customer with an address, or with a GSTIN', async () => {
    const withAddress = await addCustomer({
      name: 'Ravi',
      stateCode: '36',
      address: { line1: '4 Lane', city: 'Hyderabad', pincode: '500002' },
    });
    expect((await issued({ ...big, customerId: withAddress.id })).status).toBe(200);
    const registered = await addCustomer({ name: 'Sita Traders', stateCode: '36', gstin: testGstin('36') });
    expect((await issued({ ...big, customerId: registered.id })).status).toBe(200);
  });

  it('allows a walk-in sale just under Rs 50,000', async () => {
    expect((await issued({ customerId: null, lines: [line({ qty: 1000, ratePaise: 4_999_999 })] })).status).toBe(200);
  });
});

describe('POST /v1/invoices/{id}/share', () => {
  it('returns the link, a message in the bill language and a WhatsApp link to the customer', async () => {
    const customer = await addCustomer({ name: 'Ravi', stateCode: '36', whatsapp: '9123456789' });
    const bill = (await issued({ customerId: customer.id })).body;
    const res = await share(bill.id);
    expect(res.status).toBe(200);
    expect(res.body.language).toBe('te');
    expect(res.body.url).toMatch(/^https:\/\/bills\.test\/i\/[A-Za-z0-9_-]{32}$/);
    expect(res.body.message).toContain('INV/2026-27/0001');
    expect(res.body.message).toContain('₹236.00');
    expect(res.body.message).toContain('18-12-2026');
    expect(res.body.message.endsWith(res.body.url)).toBe(true);
    expect(res.body.whatsappUrl).toBe(`https://wa.me/919123456789?text=${encodeURIComponent(res.body.message)}`);
    // The same link every time.
    expect((await share(bill.id)).body.url).toBe(res.body.url);
  });

  it('shares in another language with ?lang= and asks for that PDF', async () => {
    // A walk-in sale: no number, so WhatsApp lets the owner pick the chat.
    const bill = (await issued({ customerId: null })).body;
    const res = await share(bill.id, 'en');
    expect(res.body.url).toMatch(/\?lang=en$/);
    expect(res.body.message).toMatch(/^Lakshmi Kirana: bill INV\/2026-27\/0001 for ₹236\.00, due 18-12-2026/);
    expect(res.body.whatsappUrl).toMatch(/^https:\/\/wa\.me\/\?text=/);
    expect(queue.requests.at(-1)).toMatchObject({ invoiceId: bill.id, language: 'en', state: `paid-${bill.totals.totalPaise}` });
  });

  it('refuses a draft and a cancelled bill, and another business', async () => {
    const draft = await request(app)
      .post('/v1/invoices')
      .set(as('a'))
      .set('Idempotency-Key', 'share-draft-key-0001')
      .send({ customerId: null, dueDate: '2026-12-18', notes: null, lines: [line()] });
    expect((await share(draft.body.id)).status).toBe(409);
    const bill = (await issued()).body;
    await request(app).post(`/v1/invoices/${bill.id}/cancel`).set(as('a')).send({ reason: null });
    expect((await share(bill.id)).status).toBe(409);
    await request(app).post('/v1/business').set(as('b')).send(validSetup());
    const other = await request(app).post(`/v1/invoices/${bill.id}/share`).set(as('b')).send({ language: null });
    expect(other.status).toBe(404);
  });

  it('checks the body', async () => {
    const bill = (await issued()).body;
    expect((await share(bill.id, 'fr')).status).toBe(400);
    expect((await request(app).post(`/v1/invoices/${bill.id}/share`).set(as('a')).send({})).status).toBe(400);
  });
});

describe("The customer's page /i/{token}", () => {
  it('shows the bill in its language with every value escaped, and safe headers', async () => {
    const bill = (await issued()).body;
    const token = tokenOf((await share(bill.id)).body.url);
    const res = await request(app).get(`/i/${token}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/html/);
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.text).toContain('<html lang="te">');
    expect(res.text).toContain('టాక్స్ ఇన్వాయిస్');
    expect(res.text).toContain('Rice &lt;b&gt;');
    expect(res.text).not.toContain('Rice <b>');
    expect(res.text).toContain(`href="/i/${token}/pdf"`);
    expect(res.text).not.toContain('<script');
  });

  it('shows another language with ?lang= and shows a cancelled bill as cancelled with nothing due', async () => {
    const bill = (await issued()).body;
    const token = tokenOf((await share(bill.id)).body.url);
    await request(app).post(`/v1/invoices/${bill.id}/cancel`).set(as('a')).send({ reason: null });
    const res = await request(app).get(`/i/${token}?lang=en`);
    expect(res.status).toBe(200);
    expect(res.text).toContain('This bill was cancelled on 11-12-2026. Do not pay it.');
    expect(res.text).toMatch(/Amount due<\/span><span>₹0\.00/);
    expect(res.text).toContain(`href="/i/${token}/pdf?lang=en"`);
  });

  it('answers 404 for an unknown or malformed token', async () => {
    expect((await request(app).get(`/i/${'x'.repeat(32)}`)).status).toBe(404);
    expect((await request(app).get('/i/short')).status).toBe(404);
  });

  it('answers 429 when the address asks too often', async () => {
    rateLimit = async () => 30;
    const res = await request(app).get(`/i/${'x'.repeat(32)}`);
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('30');
  });
});

describe('The PDF /i/{token}/pdf', () => {
  it('says it is being made, then sends the stored PDF', async () => {
    const bill = (await issued()).body;
    const token = tokenOf((await share(bill.id)).body.url);
    const first = await request(app).get(`/i/${token}/pdf`);
    expect(first.status).toBe(202);
    expect(first.text).toContain('http-equiv="refresh"');
    expect(queue.requests.at(-1)).toMatchObject({ invoiceId: bill.id, state: 'issued-0', language: 'te' });

    const owner = (await request(app).get('/v1/business').set(as('a'))).body as { id: string };
    const key = `invoices/${owner.id}/${bill.id}/issued-0-te.pdf`;
    files.files.set(key, new TextEncoder().encode('%PDF-1.7 test'));
    expect(await invoices.setPdf(owner.id, bill.id, { status: 'issued', paidPaise: 0 }, 'te', key)).toBe(true);

    const res = await request(app).get(`/i/${token}/pdf`).buffer(true);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe('attachment; filename="INV-2026-27-0001.pdf"');
  });

  it('does not record a PDF made for a status the bill no longer has', async () => {
    const bill = (await issued()).body;
    const owner = (await request(app).get('/v1/business').set(as('a'))).body as { id: string };
    await request(app).post(`/v1/invoices/${bill.id}/cancel`).set(as('a')).send({ reason: null });
    expect(await invoices.setPdf(owner.id, bill.id, { status: 'issued', paidPaise: 0 }, 'te', 'x')).toBe(false);
  });
});

describe('Fonts /assets/{file}', () => {
  it('serves our fonts for a year and nothing else', async () => {
    const res = await request(app).get('/assets/noto-sans-telugu-telugu-400-normal.woff2');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('font/woff2');
    expect(res.headers['cache-control']).toContain('immutable');
    expect((await request(app).get('/assets/..%2F..%2Fpackage.json')).status).toBe(404);
    expect((await request(app).get('/assets/other.woff2')).status).toBe(404);
  });
});

describe('logs', () => {
  it('never carry a link token, in the address or the Referer', async () => {
    const lines: string[] = [];
    const logged = createApp({
      logger: pino({ level: 'info' }, { write: (line: string) => void lines.push(line) }),
      version: 'test',
      checks: [],
      accounts: fakeAccounts(),
      ...stores,
      pdfQueue: queue,
      files,
      publicBaseUrl: 'https://bills.test',
    });
    const bill = (await issued()).body;
    const token = tokenOf((await share(bill.id)).body.url);
    await request(logged).get(`/i/${token}?lang=en`);
    await request(logged)
      .get('/assets/noto-sans-latin-400-normal.woff2')
      .set('Referer', `http://localhost:8080/i/${token}?lang=en`);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines.join('\n')).not.toContain(token);
    expect(lines.join('\n')).toContain('/i/***?lang=en');
  });

  it('hides the token in paths and full addresses', () => {
    expect(hideLinkToken('/i/abcDEF_123-abcDEF_123-abcDEF_12/pdf?lang=en')).toBe('/i/***/pdf?lang=en');
    expect(hideLinkToken('/v1/invoices')).toBe('/v1/invoices');
    expect(hideLinkToken('https://bills.test/i/abcDEF_123-abcDEF_123-abcDEF_12?lang=te')).toBe(
      'https://bills.test/i/***?lang=te',
    );
  });
});
