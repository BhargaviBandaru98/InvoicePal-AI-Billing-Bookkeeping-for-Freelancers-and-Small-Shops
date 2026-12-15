// The real MongoDB ledger store (D15): payments change bills in one transaction, two payments at once
// on one bill never pay it twice, a retried request records the money once, voids apply the ledger
// again, Issue uses advance credit, and every query is limited to one business.
import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMongoInvoiceStore, type DraftFields } from '../../src/data/invoices.js';
import { createMongoLedgerStore, type PaymentInput } from '../../src/data/ledger.js';
import { createMongoMasterStore } from '../../src/data/masters.js';
import { connectMongo, disconnectMongo } from '../../src/data/mongo.js';
import { invoiceTotals, lineAmounts } from '../../src/domain/invoice.js';

let mongo: StartedMongoDBContainer;

beforeAll(async () => {
  mongo = await new MongoDBContainer('mongo:8').start();
  await connectMongo(`${mongo.getConnectionString()}/invoicepal_ledger?directConnection=true`);
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
});

afterAll(async () => {
  await disconnectMongo();
  await mongo?.stop();
});

const shopA = new Types.ObjectId().toString();
const shopB = new Types.ObjectId().toString();
let keys = 0;
const key = () => `ledger-key-${String(++keys).padStart(6, '0')}`;

const invoices = createMongoInvoiceStore();
const masters = createMongoMasterStore();
const ledger = createMongoLedgerStore();
const at = new Date('2026-12-11T05:00:00Z');

/** Issues a Rs 236 bill (2 kg at Rs 100 plus 18%) to the customer, or a walk-in bill. */
async function bill(customerId: string | null) {
  const input = {
    itemId: null,
    name: 'Rice',
    hsnSac: '1006',
    unit: 'KGS' as const,
    qty: 2000,
    ratePaise: 10000,
    rateIncludesTax: false,
    gstRate: 1800,
    discount: null,
  };
  const lines = [{ ...input, ...lineAmounts(input, { chargesGst: true, interState: false }) }];
  const fields: DraftFields = {
    docType: 'tax_invoice',
    dueDate: '2026-12-18',
    customerId,
    customer: customerId ? { name: 'Ravi', gstin: null, stateCode: '36', address: null } : null,
    placeOfSupply: '36',
    interState: false,
    lines,
    totals: invoiceTotals(lines),
    notes: null,
  };
  const { invoice } = await invoices.createDraft(shopA, key(), fields);
  const issued = await invoices.issue(
    shopA,
    invoice.id,
    {
      ...fields,
      invoiceDate: '2026-12-11',
      financialYear: '2026-27',
      seller: {
        name: 'Lakshmi Kirana',
        address: { line1: '1 Road', city: 'Hyderabad', pincode: '500001' },
        stateCode: '36',
        gstType: 'regular',
        gstin: null,
        phone: null,
        line: null,
        style: null,
      },
      prefix: 'INV',
      language: 'te',
    },
    at,
  );
  if (!issued) throw new Error('not issued');
  return issued;
}
const BILL = 23600;

const payment = (over: Partial<PaymentInput>): PaymentInput => ({
  customerId: null,
  invoiceId: null,
  kind: 'payment',
  amountPaise: 1000,
  date: '2026-12-11',
  mode: 'cash',
  note: null,
  ...over,
});

async function customer() {
  return masters.createCustomer(shopA, {
    name: 'Ravi',
    whatsapp: null,
    gstin: null,
    stateCode: '36',
    address: null,
    language: 'te',
    remindersOff: false,
  });
}

describe('MongoDB ledger store', () => {
  it('pays oldest first, keeps advance for the next bill, and writes the customer balance', async () => {
    const c = await customer();
    const udhaar = await ledger.addUdhaar(shopA, c.id, key(), { amountPaise: 5000, date: '2026-12-01', note: 'Oil' });
    expect(udhaar).toMatchObject({ created: true, entry: { kind: 'udhaar' } });
    const b1 = await bill(c.id);
    const b2 = await bill(c.id);
    await ledger.record(shopA, key(), payment({ customerId: c.id, amountPaise: 30000 }));
    expect(await invoices.get(shopA, b1.id)).toMatchObject({ status: 'paid', paidPaise: BILL });
    expect(await invoices.get(shopA, b2.id)).toMatchObject({
      status: 'partially_paid',
      paidPaise: 30000 - 5000 - BILL,
    });

    await ledger.record(shopA, key(), payment({ customerId: c.id, amountPaise: 30000 }));
    const advance = 60000 - 5000 - 2 * BILL;
    expect(await masters.getCustomer(shopA, c.id)).toMatchObject({ balancePaise: -advance, oldestUnpaidDate: null });
    const b3 = await bill(c.id);
    expect(b3).toMatchObject({ status: 'partially_paid', paidPaise: advance });
    expect(await ledger.ledger(shopA, c.id)).toMatchObject({ balancePaise: BILL - advance, advancePaise: 0 });
  });

  it('never pays a bill twice when two payments arrive at once', async () => {
    const b = await bill(null);
    const results = await Promise.all([
      ledger.record(shopA, key(), payment({ invoiceId: b.id, amountPaise: BILL })),
      ledger.record(shopA, key(), payment({ invoiceId: b.id, amountPaise: BILL })),
    ]);
    expect(results.filter((r) => 'entry' in r)).toHaveLength(1);
    expect(results.filter((r) => 'error' in r)).toEqual([{ error: 'too_much' }]);
    expect(await invoices.get(shopA, b.id)).toMatchObject({ status: 'paid', paidPaise: BILL });
  });

  it('records a retried payment once', async () => {
    const b = await bill(null);
    const k = key();
    const first = await ledger.record(shopA, k, payment({ invoiceId: b.id }));
    const again = await ledger.record(shopA, k, payment({ invoiceId: b.id }));
    expect(again).toMatchObject({ created: false });
    expect('entry' in again && 'entry' in first && again.entry.id === first.entry.id).toBe(true);
    expect((await invoices.get(shopA, b.id))?.paidPaise).toBe(1000);
  });

  it('voids once, undoing what the entry paid; cancel needs the bill unpaid', async () => {
    const c = await customer();
    const b = await bill(c.id);
    const made = await ledger.record(shopA, key(), payment({ invoiceId: b.id, amountPaise: 1000 }));
    if (!('entry' in made)) throw new Error('not recorded');
    expect(await invoices.cancel(shopA, b.id, null, at)).toBeNull();
    const voided = await ledger.void(shopA, made.entry.id, 'Wrong bill', at);
    expect(voided).toMatchObject({ voided: true, voidReason: 'Wrong bill' });
    expect(await ledger.void(shopA, made.entry.id, 'Again', at)).toEqual({ error: 'already_voided' });
    expect(await invoices.get(shopA, b.id)).toMatchObject({ status: 'issued', paidPaise: 0 });
    expect(await invoices.cancel(shopA, b.id, null, at)).toMatchObject({ status: 'cancelled' });
    expect(await masters.getCustomer(shopA, c.id)).toMatchObject({ balancePaise: 0, oldestUnpaidDate: null });
    expect((await ledger.invoiceEntries(shopA, b.id))?.map((e) => e.voided)).toEqual([true]);
  });

  it('keeps every business to its own records', async () => {
    const c = await customer();
    const b = await bill(c.id);
    expect(await ledger.record(shopB, key(), payment({ invoiceId: b.id }))).toEqual({ error: 'not_found' });
    expect(await ledger.record(shopB, key(), payment({ customerId: c.id }))).toEqual({ error: 'not_found' });
    expect(await ledger.addUdhaar(shopB, c.id, key(), { amountPaise: 1, date: '2026-12-11', note: 'x' })).toEqual({
      error: 'not_found',
    });
    expect(await ledger.ledger(shopB, c.id)).toBeNull();
    expect(await ledger.invoiceEntries(shopB, b.id)).toBeNull();
    expect(await ledger.dashboard(shopB, '2026-12-11')).toEqual({
      todaySalesPaise: 0,
      todayBillCount: 0,
      receivablePaise: 0,
      overduePaise: 0,
      overdueBillCount: 0,
    });
  });

  it('adds up the dashboard from the database', async () => {
    const figures = await ledger.dashboard(shopA, '2026-12-11');
    expect(figures.todayBillCount).toBeGreaterThan(0);
    expect(figures.todaySalesPaise).toBe(figures.todayBillCount * BILL);
    expect((await ledger.dashboard(shopA, '2026-12-19')).overdueBillCount).toBeGreaterThan(0);
  });
});
