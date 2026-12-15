import { pino } from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { createApp } from '../../src/http/app.js';
import { fakeAccounts, memoryStores, pdfDeps, testGstin, validSetup } from '../fakes.js';

const logger = pino({ level: 'silent' });
const as = (uid: string) => ({ Authorization: `Bearer valid:${uid}` });

let app: Express;
let now: Date;
let keys = 0;
const key = () => `test-key-${String(++keys).padStart(8, '0')}`;

beforeEach(async () => {
  now = new Date('2026-12-11T05:00:00Z'); // 10:30 in India
  app = createApp({
    logger,
    version: 'test',
    checks: [],
    accounts: fakeAccounts(),
    ...memoryStores(),
    ...pdfDeps(),
    now: () => now,
  });
  // Owner "a": regular GST business in Telangana (36), prefix INV.
  await request(app).post('/v1/business').set(as('a')).send(validSetup());
});

const line = (over: Record<string, unknown> = {}) => ({
  itemId: null,
  name: 'Rice',
  hsnSac: '1006',
  unit: 'KGS',
  qty: 2000,
  ratePaise: 10000,
  rateIncludesTax: false,
  gstRate: 1800,
  discount: null,
  ...over,
});
const draft = (over: Record<string, unknown> = {}) => ({
  customerId: null,
  dueDate: '2026-12-18',
  notes: null,
  lines: [line()],
  ...over,
});

const create = (body: object, uid = 'a', k = key()) =>
  request(app).post('/v1/invoices').set(as(uid)).set('Idempotency-Key', k).send(body);
/** Walk-in bills in these tests are paid now (D40); a bill of a customer is left as udhaar. */
/** A walk-in bill is paid now (D40); a bill of a customer is left as udhaar. */
const issue = async (id: string, uid = 'a') => {
  const bill = (await request(app).get(`/v1/invoices/${id}`).set(as(uid))).body as { customerId?: string | null };
  const body = bill.customerId === null ? { paidNow: { mode: 'cash' } } : {};
  return request(app).post(`/v1/invoices/${id}/issue`).set(as(uid)).send(body);
};
const addCustomer = async (body: object) =>
  (await request(app).post('/v1/customers').set(as('a')).send({ whatsapp: '9000000001', ...body })).body as {
    id: string;
  };
const addItem = async (body: object) =>
  (
    await request(app)
      .post('/v1/items')
      .set(as('a'))
      .send({
        name: 'Rice',
        unit: 'KGS',
        ratePaise: 6050,
        rateIncludesTax: true,
        gstRate: 500,
        ...body,
      })
  ).body as { id: string };
const stockOf = async (id: string) => (await request(app).get(`/v1/items/${id}`).set(as('a'))).body.stockQty as number;

describe('invoices need sign-in and a business', () => {
  it('rejects requests without a token, and asks for setup first', async () => {
    expect((await request(app).get('/v1/invoices')).status).toBe(401);
    const res = await request(app).get('/v1/invoices').set(as('b'));
    expect(res.body.error.code).toBe('setup_required');
  });
});

describe('drafts (FR-1.5, FR-2.4, FR-2.6)', () => {
  it('works out the tax itself: a walk-in sale in the shop state gets CGST and SGST', async () => {
    const res = await create(draft());
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'draft',
      docType: 'tax_invoice',
      number: null,
      invoiceDate: null,
      customerId: null,
      customer: null,
      seller: null,
      placeOfSupply: '36',
      interState: false,
      totals: {
        taxablePaise: 20000,
        cgstPaise: 1800,
        sgstPaise: 1800,
        igstPaise: 0,
        roundOffPaise: 0,
        totalPaise: 23600,
      },
    });
    expect(res.body.lines[0]).toMatchObject({
      name: 'Rice',
      taxablePaise: 20000,
      cgstPaise: 1800,
      totalPaise: 23600,
    });
  });

  it('refuses tax amounts sent by the app', async () => {
    const res = await create(draft({ lines: [line({ cgstPaise: 1 })] }));
    expect(res.status).toBe(400);
  });

  it('uses IGST for a customer in another state', async () => {
    const customer = await addCustomer({
      name: 'Pune Traders',
      stateCode: '27',
      gstin: testGstin('27'),
    });
    const res = await create(draft({ customerId: customer.id }));
    expect(res.body).toMatchObject({
      placeOfSupply: '27',
      interState: true,
      customer: {
        name: 'Pune Traders',
        gstin: testGstin('27'),
        stateCode: '27',
        address: null,
      },
      totals: {
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 3600,
        totalPaise: 23600,
      },
    });
  });

  it('uses IGST for a customer without a GSTIN in another state too', async () => {
    const customer = await addCustomer({ name: 'Ramesh', stateCode: '27' });
    const res = await create(draft({ customerId: customer.id }));
    expect(res.body).toMatchObject({
      docType: 'tax_invoice',
      placeOfSupply: '27',
      interState: true,
      customer: { name: 'Ramesh', gstin: null, stateCode: '27' },
      totals: { cgstPaise: 0, sgstPaise: 0, igstPaise: 3600, totalPaise: 23600 },
    });
    const issued = await request(app).post(`/v1/invoices/${res.body.id}/issue`).set(as('a'));
    expect(issued.status).toBe(200);
    expect(issued.body).toMatchObject({ status: 'issued', interState: true, totals: { igstPaise: 3600 } });
  });

  it('makes a bill of supply without GST for a composition business', async () => {
    await request(app)
      .post('/v1/business')
      .set(as('c'))
      .send({ ...validSetup(), gstType: 'composition' });
    const res = await create(draft(), 'c');
    expect(res.body).toMatchObject({
      docType: 'bill_of_supply',
      totals: {
        taxablePaise: 20000,
        cgstPaise: 0,
        igstPaise: 0,
        totalPaise: 20000,
      },
    });
  });

  it('takes a discount in rupees or percent, before tax', async () => {
    const res = await create(
      draft({
        lines: [
          line({ discount: { kind: 'amount', value: 1000 } }),
          line({ discount: { kind: 'percent', value: 1000 } }),
        ],
      }),
    );
    expect(res.body.lines.map((l: { taxablePaise: number }) => l.taxablePaise)).toEqual([19000, 18000]);
    expect(res.body.totals).toMatchObject({
      taxablePaise: 37000,
      cgstPaise: 3330,
      sgstPaise: 3330,
      subtotalPaise: 43660,
      roundOffPaise: 40,
      totalPaise: 43700,
    });
  });

  it('refuses a discount larger than the line or above 100%', async () => {
    const tooMuch = await create(
      draft({
        lines: [line(), line({ discount: { kind: 'amount', value: 20001 } })],
      }),
    );
    expect(tooMuch.status).toBe(400);
    expect(tooMuch.body.error.details).toEqual([
      {
        path: 'lines.1.discount',
        message: 'The discount is more than the line',
      },
    ]);
    const overHundred = await create(draft({ lines: [line({ discount: { kind: 'percent', value: 10001 } })] }));
    expect(overHundred.body.error.details[0].path).toBe('lines.0.discount.value');
  });

  it('rounds the total to the rupee with a round-off', async () => {
    const res = await create(draft({ lines: [line({ qty: 1000, ratePaise: 333, gstRate: 500 })] }));
    expect(res.body.totals).toMatchObject({
      subtotalPaise: 349,
      roundOffPaise: -49,
      totalPaise: 300,
    });
  });

  it('needs an Idempotency-Key, and a retry with the same key returns the first draft', async () => {
    const noKey = await request(app).post('/v1/invoices').set(as('a')).send(draft());
    expect(noKey.status).toBe(400);
    expect(noKey.body.error.details[0].path).toBe('Idempotency-Key');
    const first = await create(draft(), 'a', 'same-key-0000000001');
    const again = await create(draft({ notes: 'changed' }), 'a', 'same-key-0000000001');
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
    expect((await request(app).get('/v1/invoices').set(as('a'))).body.data).toHaveLength(1);
  });

  it('checks dates are real', async () => {
    const res = await create(draft({ dueDate: '2026-02-30' }));
    expect(res.body.error.details[0]).toEqual({
      path: 'dueDate',
      message: 'Not a real date',
    });
  });

  it("refuses another business's customer or item, and an archived customer", async () => {
    await request(app).post('/v1/business').set(as('b')).send(validSetup());
    const theirs = (await request(app).post('/v1/customers').set(as('b')).send({ name: 'Theirs', stateCode: '36' }))
      .body;
    const theirItem = (
      await request(app).post('/v1/items').set(as('b')).send({
        name: 'X',
        unit: 'PCS',
        ratePaise: 1,
        rateIncludesTax: true,
        gstRate: 0,
      })
    ).body;
    const res = await create(draft({ customerId: theirs.id, lines: [line({ itemId: theirItem.id })] }));
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toEqual(['customerId', 'lines.0.itemId']);

    const old = await addCustomer({ name: 'Old', stateCode: '36' });
    await request(app).put(`/v1/customers/${old.id}`).set(as('a')).send({
      name: 'Old',
      whatsapp: null,
      gstin: null,
      stateCode: '36',
      address: null,
      language: 'te',
      remindersOff: false,
      archived: true,
    });
    const archived = await create(draft({ customerId: old.id }));
    expect(archived.body.error.details).toEqual([{ path: 'customerId', message: 'This customer is archived' }]);
  });

  it('saves the whole draft with PUT: the customer and notes can be cleared', async () => {
    const customer = await addCustomer({ name: 'Ravi', stateCode: '36' });
    const made = await create(draft({ customerId: customer.id, notes: 'Deliver Monday' }));
    const saved = await request(app)
      .put(`/v1/invoices/${made.body.id}`)
      .set(as('a'))
      .send(draft({ lines: [line({ qty: 1000 })] }));
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({
      customerId: null,
      customer: null,
      notes: null,
      totals: { totalPaise: 11800 },
    });
  });
});

describe('issue (FR-2.3, FR-3.4, FR-9.1)', () => {
  it('numbers, dates and copies the details only on Confirm; drafts use no numbers', async () => {
    const customer = await addCustomer({ name: 'Ravi', stateCode: '36' });
    await create(draft()); // an abandoned draft
    const second = await create(draft({ customerId: customer.id }));
    // The customer is renamed before Issue: the invoice gets the name as it is at Issue.
    await request(app).put(`/v1/customers/${customer.id}`).set(as('a')).send({
      name: 'Ravi Kumar',
      whatsapp: '9000000001',
      gstin: null,
      stateCode: '36',
      address: null,
      language: 'te',
      remindersOff: false,
      archived: false,
    });
    const res = await issue(second.body.id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'issued',
      number: 'INV/2026-27/0001',
      financialYear: '2026-27',
      invoiceDate: '2026-12-11',
      issuedAt: now.toISOString(),
      customer: { name: 'Ravi Kumar' },
      seller: {
        name: 'Lakshmi Kirana',
        stateCode: '36',
        gstType: 'regular',
        gstin: testGstin('36'),
        phone: '9876543210',
        line: 'FSSAI 12345678901234',
        style: { layout: 'plain', color: 'black', font: 'sans', heading: null },
        address: { city: 'Hyderabad' },
      },
    });

    // Later edits to the customer never change the issued invoice.
    await request(app).put(`/v1/customers/${customer.id}`).set(as('a')).send({
      name: 'Someone Else',
      whatsapp: null,
      gstin: null,
      stateCode: '36',
      address: null,
      language: 'te',
      remindersOff: false,
      archived: false,
    });
    expect((await request(app).get(`/v1/invoices/${second.body.id}`).set(as('a'))).body.customer.name).toBe(
      'Ravi Kumar',
    );
  });

  it('counts up within a financial year and starts again in April', async () => {
    const numbers: string[] = [];
    for (const at of ['2026-12-11T05:00:00Z', '2027-03-31T18:29:00Z', '2027-03-31T18:31:00Z']) {
      now = new Date(at);
      const made = await create(draft({ dueDate: '2027-04-30' }));
      numbers.push((await issue(made.body.id)).body.number);
    }
    expect(numbers).toEqual(['INV/2026-27/0001', 'INV/2026-27/0002', 'INV/2027-28/0001']);
  });

  it('needs a line and a due date from today on', async () => {
    const empty = await create(draft({ lines: [], dueDate: '2026-12-10' }));
    const res = await issue(empty.body.id);
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toEqual(['lines', 'dueDate']);
  });

  it('cannot be saved or issued again once issued (FR-2.9)', async () => {
    const made = await create(draft());
    await issue(made.body.id);
    const save = await request(app).put(`/v1/invoices/${made.body.id}`).set(as('a')).send(draft());
    expect(save.status).toBe(409);
    expect(save.body.error.code).toBe('invalid_state');
    expect((await issue(made.body.id)).status).toBe(409);
  });

  it('lowers stock of tracked items on Issue and puts it back on Cancel', async () => {
    const tracked = await addItem({
      name: 'Rice',
      trackStock: true,
      stockQty: 2500,
    });
    const untracked = await addItem({
      name: 'Bag',
      unit: 'PCS',
      stockQty: 10000,
    });
    const buyer = await addCustomer({ name: 'Ravi', stateCode: '36' });
    const made = await create(
      draft({
        customerId: buyer.id,
        lines: [line({ itemId: tracked.id, qty: 1000 }), line({ itemId: untracked.id, qty: 1000 })],
      }),
    );
    expect(await stockOf(tracked.id)).toBe(2500); // a draft takes no stock
    await issue(made.body.id);
    expect(await stockOf(tracked.id)).toBe(1500);
    expect(await stockOf(untracked.id)).toBe(10000);

    const cancelled = await request(app)
      .post(`/v1/invoices/${made.body.id}/cancel`)
      .set(as('a'))
      .send({ reason: 'Wrong rate' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({
      status: 'cancelled',
      number: 'INV/2026-27/0001',
      cancelReason: 'Wrong rate',
      cancelledAt: now.toISOString(),
    });
    expect(await stockOf(tracked.id)).toBe(2500);
    // Cancelling twice changes nothing.
    expect(
      (await request(app).post(`/v1/invoices/${made.body.id}/cancel`).set(as('a')).send({ reason: null })).status,
    ).toBe(409);
    expect(await stockOf(tracked.id)).toBe(2500);
  });

  it('only cancels issued invoices', async () => {
    const made = await create(draft());
    const res = await request(app).post(`/v1/invoices/${made.body.id}/cancel`).set(as('a')).send({ reason: null });
    expect(res.status).toBe(409);
  });
});

describe('udhaar needs a customer with a number (D40)', () => {
  const issueWith = (id: string, body: object) => request(app).post(`/v1/invoices/${id}/issue`).set(as('a')).send(body);

  it('refuses an unpaid walk-in bill, and records a paid one as paid, once', async () => {
    const made = await create(draft());
    const unpaid = await issueWith(made.body.id, {});
    expect(unpaid.status).toBe(400);
    expect(unpaid.body.error.details[0].path).toBe('customerId');
    const paid = await issueWith(made.body.id, { paidNow: { mode: 'upi' } });
    expect(paid.body).toMatchObject({ status: 'paid', paidPaise: paid.body.totals.totalPaise });
    // Sent again: nothing more is recorded.
    expect((await issueWith(made.body.id, { paidNow: { mode: 'upi' } })).status).toBe(409);
    const entries = (await request(app).get(`/v1/invoices/${made.body.id}/payments`).set(as('a'))).body;
    expect(entries.data ?? entries).toHaveLength(1);
  });

  it("refuses udhaar for a customer without a WhatsApp number, unless paid now", async () => {
    const noNumber = (await request(app).post('/v1/customers').set(as('a')).send({ name: 'Mani', stateCode: '36' })).body;
    const made = await create(draft({ customerId: noNumber.id }));
    const res = await issueWith(made.body.id, {});
    expect(res.body.error.details[0].path).toBe('customerWhatsapp');
    expect((await issueWith(made.body.id, { paidNow: { mode: 'cash' } })).body.status).toBe('paid');
    expect((await issueWith((await create(draft())).body.id, { paidNow: { mode: 'card' } })).status).toBe(400);
  });
});

describe('list and isolation', () => {
  it('lists newest first, by status, and finds by number or customer name', async () => {
    const ravi = await addCustomer({ name: 'Ravi', stateCode: '36' });
    const first = await create(draft({ customerId: ravi.id }));
    await issue(first.body.id);
    await create(draft());
    const all = (await request(app).get('/v1/invoices').set(as('a'))).body;
    expect(all.data.map((i: { status: string }) => i.status)).toEqual(['draft', 'issued']);
    const issued = (await request(app).get('/v1/invoices?status=issued').set(as('a'))).body.data;
    expect(issued).toHaveLength(1);
    expect((await request(app).get('/v1/invoices?q=0001').set(as('a'))).body.data).toHaveLength(1);
    expect((await request(app).get('/v1/invoices?q=rav').set(as('a'))).body.data).toHaveLength(1);
    expect((await request(app).get('/v1/invoices?status=paidd').set(as('a'))).status).toBe(400);
  });

  it("never shows or changes another business's invoice", async () => {
    const made = await create(draft());
    await request(app).post('/v1/business').set(as('b')).send(validSetup());
    expect((await request(app).get(`/v1/invoices/${made.body.id}`).set(as('b'))).status).toBe(404);
    expect((await issue(made.body.id, 'b')).status).toBe(404);
    expect((await request(app).get('/v1/invoices').set(as('b'))).body.data).toHaveLength(0);
  });
});
