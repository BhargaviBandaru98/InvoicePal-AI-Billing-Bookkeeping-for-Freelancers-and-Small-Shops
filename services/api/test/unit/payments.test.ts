import { pino } from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { createApp } from '../../src/http/app.js';
import { fakeAccounts, memoryPdfQueue, memoryStores, pdfDeps, validSetup } from '../fakes.js';

const logger = pino({ level: 'silent' });
const as = (uid: string) => ({ Authorization: `Bearer valid:${uid}` });

let app: Express;
let now: Date;
let queue: ReturnType<typeof memoryPdfQueue>;
let keys = 0;
const key = () => `pay-key-${String(++keys).padStart(8, '0')}`;

// One line: 2 kg at Rs 100 plus 18% GST = Rs 236.00.
const BILL = 23600;
const line = {
  itemId: null,
  name: 'Rice',
  hsnSac: '1006',
  unit: 'KGS',
  qty: 2000,
  ratePaise: 10000,
  rateIncludesTax: false,
  gstRate: 1800,
  discount: null,
};

beforeEach(async () => {
  now = new Date('2026-12-11T05:00:00Z'); // 10:30 in India
  queue = memoryPdfQueue();
  app = createApp({
    logger,
    version: 'test',
    checks: [],
    accounts: fakeAccounts(),
    ...memoryStores(() => now),
    ...pdfDeps(),
    pdfQueue: queue,
    now: () => now,
  });
  await request(app).post('/v1/business').set(as('a')).send(validSetup());
});

const addCustomer = async (over: object = {}) =>
  (
    await request(app)
      .post('/v1/customers')
      .set(as('a'))
      .send({ name: 'Ravi', stateCode: '36', whatsapp: '9000000001', ...over })
  ).body as {
    id: string;
  };

/** Issues a bill; the clock moves a second on, so bills of the same day keep their order. */
async function bill(customerId: string | null, over: object = {}) {
  const created = await request(app)
    .post('/v1/invoices')
    .set(as('a'))
    .set('Idempotency-Key', key())
    .send({ customerId, dueDate: '2026-12-18', notes: null, lines: [line], ...over });
  const res = await request(app).post(`/v1/invoices/${created.body.id}/issue`).set(as('a')).send();
  expect(res.status).toBe(200);
  now = new Date(now.getTime() + 1000);
  return res.body as { id: string; number: string; status: string; paidPaise: number };
}

const pay = (body: object, k = key(), uid = 'a') =>
  request(app)
    .post('/v1/payments')
    .set(as(uid))
    .set('Idempotency-Key', k)
    .send({
      customerId: null,
      invoiceId: null,
      kind: 'payment',
      date: '2026-12-11',
      mode: 'cash',
      note: null,
      ...body,
    });
const getBill = async (id: string) => (await request(app).get(`/v1/invoices/${id}`).set(as('a'))).body;
const ledger = async (customerId: string) =>
  (await request(app).get(`/v1/customers/${customerId}/ledger`).set(as('a'))).body;
const voidEntry = (id: string, reason = 'Wrong amount') =>
  request(app).post(`/v1/ledger/${id}/void`).set(as('a')).send({ reason });

describe('payments need sign-in and a business', () => {
  it('rejects requests without a token, and asks for setup first', async () => {
    expect((await request(app).post('/v1/payments').send({})).status).toBe(401);
    expect((await request(app).get('/v1/dashboard').set(as('b'))).body.error.code).toBe('setup_required');
  });
});

describe('POST /v1/payments against a bill (FR-5.2)', () => {
  it('makes the bill part-paid, then paid, and refuses more than is left', async () => {
    const ravi = await addCustomer();
    const b = await bill(ravi.id);
    const first = await pay({ invoiceId: b.id, amountPaise: 10000, mode: 'upi', note: 'GPay' });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({
      kind: 'payment',
      amountPaise: 10000,
      mode: 'upi',
      note: 'GPay',
      invoiceId: b.id,
      invoiceNumber: 'INV/2026-27/0001',
      customerId: ravi.id,
      voided: false,
    });
    expect(await getBill(b.id)).toMatchObject({ status: 'partially_paid', paidPaise: 10000 });

    const over = await pay({ invoiceId: b.id, amountPaise: BILL - 10000 + 1 });
    expect(over.status).toBe(400);
    expect(over.body.error.details).toEqual([{ path: 'amountPaise', message: expect.any(String) }]);

    expect((await pay({ invoiceId: b.id, amountPaise: BILL - 10000 })).status).toBe(201);
    expect(await getBill(b.id)).toMatchObject({ status: 'paid', paidPaise: BILL });
    const list = await request(app).get(`/v1/invoices/${b.id}/payments`).set(as('a'));
    expect(list.body.map((e: { amountPaise: number }) => e.amountPaise)).toEqual([BILL - 10000, 10000]);
  });

  it('records the money once when the same request is sent again', async () => {
    const b = await bill((await addCustomer()).id);
    const k = key();
    const first = await pay({ invoiceId: b.id, amountPaise: 5000 }, k);
    const again = await pay({ invoiceId: b.id, amountPaise: 5000 }, k);
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
    expect((await getBill(b.id)).paidPaise).toBe(5000);
  });

  it('checks every field', async () => {
    const c = await addCustomer();
    const b = await bill(c.id);
    const bad = async (body: object) => (await pay({ amountPaise: 100, ...body })).body.error?.details;
    expect(await bad({})).toEqual([expect.objectContaining({ path: 'invoiceId' })]);
    expect(await bad({ customerId: c.id, invoiceId: b.id })).toEqual([expect.objectContaining({ path: 'invoiceId' })]);
    expect(await bad({ invoiceId: b.id, mode: null })).toEqual([expect.objectContaining({ path: 'mode' })]);
    expect(await bad({ invoiceId: b.id, kind: 'adjustment' })).toEqual([expect.objectContaining({ path: 'mode' })]);
    expect(await bad({ invoiceId: b.id, amountPaise: 0 })).toEqual([expect.objectContaining({ path: 'amountPaise' })]);
    expect(await bad({ invoiceId: b.id, date: '2026-12-12' })).toEqual([{ path: 'date', message: expect.any(String) }]);
    expect((await pay({ invoiceId: b.id, amountPaise: 100 }, 'short')).status).toBe(400);
  });

  it('takes payments only on issued bills of this business', async () => {
    const draft = await request(app)
      .post('/v1/invoices')
      .set(as('a'))
      .set('Idempotency-Key', key())
      .send({ customerId: null, dueDate: '2026-12-18', notes: null, lines: [line] });
    expect((await pay({ invoiceId: draft.body.id, amountPaise: 100 })).status).toBe(409);
    const b = await bill((await addCustomer()).id);
    await request(app).post('/v1/business').set(as('b')).send(validSetup());
    expect((await pay({ invoiceId: b.id, amountPaise: 100 }, key(), 'b')).status).toBe(404);
    expect((await pay({ customerId: 'a'.repeat(24), amountPaise: 100 })).status).toBe(404);
  });
});

describe('the udhaar ledger (FR-5.1, FR-5.3, FR-5.4)', () => {
  it('a general payment pays the oldest first, and advance pays the next bill', async () => {
    const c = await addCustomer();
    const udhaar = await request(app)
      .post(`/v1/customers/${c.id}/ledger`)
      .set(as('a'))
      .set('Idempotency-Key', key())
      .send({ amountPaise: 5000, date: '2026-12-01', note: 'Oil on credit' });
    expect(udhaar.status).toBe(201);
    expect(udhaar.body).toMatchObject({ kind: 'udhaar', note: 'Oil on credit', paidPaise: 0 });
    const b1 = await bill(c.id);
    const b2 = await bill(c.id);
    expect(await ledger(c.id)).toMatchObject({
      balancePaise: 5000 + 2 * BILL,
      advancePaise: 0,
      oldestUnpaidDate: '2026-12-01',
    });

    expect((await pay({ customerId: c.id, amountPaise: 30000 })).status).toBe(201);
    expect(await getBill(b1.id)).toMatchObject({ status: 'paid', paidPaise: BILL });
    expect(await getBill(b2.id)).toMatchObject({ status: 'partially_paid', paidPaise: 30000 - 5000 - BILL });
    const after = await ledger(c.id);
    expect(after).toMatchObject({ balancePaise: 5000 + 2 * BILL - 30000, oldestUnpaidDate: '2026-12-11' });
    expect(after.entries.find((e: { kind: string }) => e.kind === 'udhaar')).toMatchObject({ paidPaise: 5000 });

    await pay({ customerId: c.id, kind: 'adjustment', mode: null, amountPaise: 30000 });
    const advance = 2 * 30000 - 5000 - 2 * BILL;
    expect(await ledger(c.id)).toMatchObject({ balancePaise: -advance, advancePaise: advance, oldestUnpaidDate: null });
    const customer = await request(app).get(`/v1/customers/${c.id}`).set(as('a'));
    expect(customer.body).toMatchObject({ balancePaise: -advance, oldestUnpaidDate: null });

    const b3 = await bill(c.id);
    expect(b3).toMatchObject({ status: 'partially_paid', paidPaise: advance });
  });

  it('lists bills, entries and payments newest first, with cancelled bills marked', async () => {
    const c = await addCustomer();
    const b1 = await bill(c.id);
    await request(app).post(`/v1/invoices/${b1.id}/cancel`).set(as('a')).send({ reason: 'Typo' });
    await pay({ customerId: c.id, amountPaise: 1000 });
    const res = await ledger(c.id);
    expect(res.entries.map((e: { kind: string; voided: boolean }) => [e.kind, e.voided])).toEqual([
      ['payment', false],
      ['bill', true],
    ]);
    expect(res.entries[1]).toMatchObject({ invoiceNumber: 'INV/2026-27/0001', voidReason: 'Typo' });
    expect(res).toMatchObject({ balancePaise: -1000, advancePaise: 1000 });
  });

  it('needs a note and a date that is not in the future for udhaar', async () => {
    const c = await addCustomer();
    const send = (body: object) =>
      request(app).post(`/v1/customers/${c.id}/ledger`).set(as('a')).set('Idempotency-Key', key()).send(body);
    expect((await send({ amountPaise: 100, date: '2026-12-11', note: ' ' })).status).toBe(400);
    expect((await send({ amountPaise: 100, date: '2026-12-12', note: 'x' })).status).toBe(400);
    const missing = await request(app)
      .post(`/v1/customers/${'a'.repeat(24)}/ledger`)
      .set(as('a'))
      .set('Idempotency-Key', key())
      .send({ amountPaise: 100, date: '2026-12-11', note: 'x' });
    expect(missing.status).toBe(404);
    expect(
      (
        await request(app)
          .get(`/v1/customers/${'a'.repeat(24)}/ledger`)
          .set(as('a'))
      ).status,
    ).toBe(404);
  });

  it("keeps one shop's ledger from another", async () => {
    const c = await addCustomer();
    await request(app).post('/v1/business').set(as('b')).send(validSetup());
    expect((await request(app).get(`/v1/customers/${c.id}/ledger`).set(as('b'))).status).toBe(404);
  });
});

describe('POST /v1/ledger/{id}/void', () => {
  it('undoes a payment and applies the rest again; never twice', async () => {
    const c = await addCustomer();
    const b1 = await bill(c.id);
    const b2 = await bill(c.id);
    const general = await pay({ customerId: c.id, amountPaise: BILL + 500 });
    await pay({ invoiceId: b2.id, amountPaise: 1000 });
    expect(await getBill(b1.id)).toMatchObject({ status: 'paid', paidPaise: BILL });
    expect(await getBill(b2.id)).toMatchObject({ status: 'partially_paid', paidPaise: 1500 });

    const res = await voidEntry(general.body.id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ voided: true, voidReason: 'Wrong amount' });
    expect(await getBill(b1.id)).toMatchObject({ status: 'issued', paidPaise: 0 });
    expect(await getBill(b2.id)).toMatchObject({ status: 'partially_paid', paidPaise: 1000 });
    expect((await ledger(c.id)).balancePaise).toBe(2 * BILL - 1000);

    expect((await voidEntry(general.body.id)).status).toBe(409);
    expect((await voidEntry('b'.repeat(24))).status).toBe(404);
    expect(
      (await request(app).post(`/v1/ledger/${general.body.id}/void`).set(as('a')).send({ reason: '' })).status,
    ).toBe(400);
  });

  it('a bill with money on it is cancelled only after the payments are voided', async () => {
    const c = await addCustomer();
    const b = await bill(c.id);
    const payment = await pay({ invoiceId: b.id, amountPaise: 1000 });
    const refused = await request(app).post(`/v1/invoices/${b.id}/cancel`).set(as('a')).send({ reason: null });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('has_payments');
    await voidEntry(payment.body.id);
    const cancelled = await request(app).post(`/v1/invoices/${b.id}/cancel`).set(as('a')).send({ reason: null });
    expect(cancelled.status).toBe(200);
    expect((await ledger(c.id)).balancePaise).toBe(0);
  });
});

describe('a paid bill on the customer page and PDF', () => {
  it('shows the amount paid and asks for a new PDF', async () => {
    const b = await bill((await addCustomer()).id);
    await pay({ invoiceId: b.id, amountPaise: 10000 });
    const shared = await request(app).post(`/v1/invoices/${b.id}/share`).set(as('a')).send({ language: 'en' });
    expect(queue.requests.at(-1)).toMatchObject({ invoiceId: b.id, state: 'partially_paid-10000', language: 'en' });
    const page = await request(app).get(new URL(shared.body.url).pathname + '?lang=en');
    expect(page.text).toContain('Amount paid');
    expect(page.text).toContain('₹100.00');
    expect(page.text).toContain('₹136.00');
  });
});

describe('POST /v1/customers/{id}/statement (FR-5.4)', () => {
  it("gives what is owed, since when, and each unpaid bill's link", async () => {
    const c = await addCustomer({ whatsapp: '9123456789', language: 'en' });
    const b1 = await bill(c.id);
    await bill(c.id);
    await pay({ invoiceId: b1.id, amountPaise: 3600 });
    const res = await request(app).post(`/v1/customers/${c.id}/statement`).set(as('a')).send({ language: null });
    expect(res.status).toBe(200);
    expect(res.body.language).toBe('en');
    const lines = (res.body.message as string).split('\n');
    expect(lines[0]).toBe('Lakshmi Kirana: you have ₹436.00 to pay, unpaid since 11-12-2026.');
    expect(lines.slice(2)).toEqual([
      'Unpaid bills:',
      expect.stringMatching(/^INV\/2026-27\/0001 - ₹200\.00: https:\/\/bills\.test\/i\/[A-Za-z0-9_-]{32}\?lang=en$/),
      expect.stringMatching(/^INV\/2026-27\/0002 - ₹236\.00: https:\/\/bills\.test\/i\//),
    ]);
    expect(res.body.whatsappUrl).toBe(`https://wa.me/919123456789?text=${encodeURIComponent(res.body.message)}`);

    const te = await request(app).post(`/v1/customers/${c.id}/statement`).set(as('a')).send({ language: 'te' });
    expect(te.body.message).toContain('చెల్లించాలి');
  });

  it('says so when nothing is owed', async () => {
    const c = await addCustomer();
    const res = await request(app).post(`/v1/customers/${c.id}/statement`).set(as('a')).send({ language: null });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('nothing_due');
  });
});

describe('GET /v1/dashboard', () => {
  it("adds up today's sales, money due and overdue", async () => {
    const c = await addCustomer();
    const b1 = await bill(c.id, { dueDate: '2026-12-11' });
    await bill((await addCustomer()).id);
    await pay({ invoiceId: b1.id, amountPaise: 1000 });
    await request(app)
      .post(`/v1/customers/${c.id}/ledger`)
      .set(as('a'))
      .set('Idempotency-Key', key())
      .send({ amountPaise: 500, date: '2026-12-10', note: 'Sugar' });
    // The payment was against the bill, so the udhaar entry is still owed in full.
    const today = await request(app).get('/v1/dashboard').set(as('a'));
    expect(today.body).toEqual({
      today: '2026-12-11',
      todaySalesPaise: 2 * BILL,
      todayBillCount: 2,
      receivablePaise: 2 * BILL - 1000 + 500,
      overduePaise: 0,
      overdueBillCount: 0,
      lowStockCount: 0,
    });
    now = new Date('2026-12-12T05:00:00Z');
    const tomorrow = await request(app).get('/v1/dashboard').set(as('a'));
    expect(tomorrow.body).toMatchObject({ todaySalesPaise: 0, overduePaise: BILL - 1000, overdueBillCount: 1 });
  });
});
