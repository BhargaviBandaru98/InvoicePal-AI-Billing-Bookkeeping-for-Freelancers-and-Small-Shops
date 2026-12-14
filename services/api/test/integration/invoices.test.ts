// The real MongoDB invoice store: drafts take no number, Issue numbers and lowers stock in one
// transaction, numbers never repeat even when issued at the same time, Cancel puts back stock,
// an Idempotency-Key never makes two drafts, and every query is limited to one business.
import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMongoInvoiceStore, type DraftFields, type IssueFields } from '../../src/data/invoices.js';
import { createMongoMasterStore } from '../../src/data/masters.js';
import { connectMongo, disconnectMongo } from '../../src/data/mongo.js';
import { invoiceTotals, lineAmounts } from '../../src/domain/invoice.js';

let mongo: StartedMongoDBContainer;

beforeAll(async () => {
  mongo = await new MongoDBContainer('mongo:8').start();
  await connectMongo(`${mongo.getConnectionString()}/invoicepal_invoices?directConnection=true`);
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
});

afterAll(async () => {
  await disconnectMongo();
  await mongo?.stop();
});

const shopA = new Types.ObjectId().toString();
const shopB = new Types.ObjectId().toString();
const supply = { chargesGst: true, interState: false };
let keys = 0;
const key = () => `integration-key-${String(++keys).padStart(6, '0')}`;

const draft = (itemId: string | null = null, qty = 1000): DraftFields => {
  const input = {
    itemId,
    name: 'Rice',
    hsnSac: '1006',
    unit: 'KGS' as const,
    qty,
    ratePaise: 6050,
    rateIncludesTax: true,
    gstRate: 500,
    discount: null,
  };
  const lines = [{ ...input, ...lineAmounts(input, supply) }];
  return {
    docType: 'tax_invoice',
    dueDate: '2026-12-18',
    customerId: null,
    customer: null,
    placeOfSupply: '36',
    interState: false,
    lines,
    totals: invoiceTotals(lines),
    notes: null,
  };
};

const issueFields = (d: DraftFields, financialYear = '2026-27'): IssueFields => ({
  ...d,
  invoiceDate: '2026-12-11',
  financialYear,
  seller: {
    name: 'Lakshmi Kirana',
    address: { line1: '1 Road', city: 'Hyderabad', pincode: '500001' },
    stateCode: '36',
    gstType: 'regular',
    gstin: null,
    phone: '9876543210',
    line: 'FSSAI 12345678901234',
    style: null,
  },
  prefix: 'INV',
  language: 'te',
});

describe('MongoDB invoice store', () => {
  const store = createMongoInvoiceStore();
  const masters = createMongoMasterStore();
  const at = new Date('2026-12-11T05:00:00Z');

  it('returns the first draft for a repeated Idempotency-Key', async () => {
    const first = await store.createDraft(shopA, 'repeat-key-000000001', draft());
    const again = await store.createDraft(shopA, 'repeat-key-000000001', draft());
    expect(first.created).toBe(true);
    expect(again).toMatchObject({
      created: false,
      invoice: { id: first.invoice.id },
    });
    // The same key in another business is a different draft.
    expect((await store.createDraft(shopB, 'repeat-key-000000001', draft())).created).toBe(true);
  });

  it('numbers on Issue, lowers stock, and Cancel puts it back', async () => {
    const rice = await masters.createItem(shopA, {
      name: 'Rice',
      aliases: [],
      hsnSac: null,
      unit: 'KGS',
      ratePaise: 6050,
      rateIncludesTax: true,
      gstRate: 500,
      trackStock: true,
      lowStockAt: null,
      stockQty: 2500,
    });
    const { invoice } = await store.createDraft(shopA, key(), draft(rice.id, 1000));
    expect(invoice.number).toBeNull();
    const issued = await store.issue(shopA, invoice.id, issueFields(draft(rice.id, 1000)), at);
    expect(issued).toMatchObject({
      status: 'issued',
      number: 'INV/2026-27/0001',
      invoiceDate: '2026-12-11',
      seller: { name: 'Lakshmi Kirana' },
    });
    expect((await masters.getItem(shopA, rice.id))?.stockQty).toBe(1500);

    // Issue again does nothing.
    expect(await store.issue(shopA, invoice.id, issueFields(draft(rice.id, 1000)), at)).toBeNull();
    expect((await masters.getItem(shopA, rice.id))?.stockQty).toBe(1500);

    const cancelled = await store.cancel(shopA, invoice.id, 'Wrong rate', at);
    expect(cancelled).toMatchObject({
      status: 'cancelled',
      number: 'INV/2026-27/0001',
      cancelReason: 'Wrong rate',
    });
    expect((await masters.getItem(shopA, rice.id))?.stockQty).toBe(2500);
    expect(await store.cancel(shopA, invoice.id, null, at)).toBeNull();
    expect((await masters.getItem(shopA, rice.id))?.stockQty).toBe(2500);
  });

  it('gives every invoice its own number when many are issued at once', async () => {
    const drafts = await Promise.all(Array.from({ length: 8 }, () => store.createDraft(shopB, key(), draft())));
    const issued = await Promise.all(
      drafts.map(({ invoice }) => store.issue(shopB, invoice.id, issueFields(draft()), at)),
    );
    const numbers = issued.map((i) => i?.number).sort();
    expect(numbers).toEqual(Array.from({ length: 8 }, (_, i) => `INV/2026-27/${String(i + 1).padStart(4, '0')}`));
  });

  it('starts a new count in a new financial year', async () => {
    const { invoice } = await store.createDraft(shopA, key(), draft());
    expect((await store.issue(shopA, invoice.id, issueFields(draft(), '2027-28'), at))?.number).toBe(
      'INV/2027-28/0001',
    );
  });

  it('saves only drafts, and never across businesses', async () => {
    const { invoice } = await store.createDraft(shopA, key(), draft());
    expect(await store.saveDraft(shopB, invoice.id, draft())).toBeNull();
    expect(await store.get(shopB, invoice.id)).toBeNull();
    expect(await store.issue(shopB, invoice.id, issueFields(draft()), at)).toBeNull();
    const saved = await store.saveDraft(shopA, invoice.id, {
      ...draft(),
      notes: 'Deliver Monday',
    });
    expect(saved?.notes).toBe('Deliver Monday');
    await store.issue(shopA, invoice.id, issueFields(draft()), at);
    expect(await store.saveDraft(shopA, invoice.id, draft())).toBeNull();
  });

  it('lists newest first and finds by number, as text', async () => {
    const list = await store.list(shopA, { limit: 50, offset: 0 });
    const times = list.data.map((i) => i.createdAt.getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    expect((await store.list(shopA, { q: '2026-27/0001', limit: 50, offset: 0 })).data).toHaveLength(1);
    expect((await store.list(shopA, { q: '.*', limit: 50, offset: 0 })).data).toHaveLength(0);
    expect((await store.list(shopA, { status: 'cancelled', limit: 50, offset: 0 })).data).toHaveLength(1);
  });
  it('keeps one link token per bill, finds the bill by it, and records PDFs per status', async () => {
    const { invoice } = await store.createDraft(shopA, key(), draft());
    expect(await store.share(shopA, invoice.id)).toBeNull(); // a draft has no link
    const issued = await store.issue(shopA, invoice.id, issueFields(draft()), at);
    expect(issued?.language).toBe('te');
    const first = await store.share(shopA, invoice.id);
    expect(first?.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect((await store.share(shopA, invoice.id))?.token).toBe(first?.token);
    expect(await store.share(shopB, invoice.id)).toBeNull();

    const found = await store.findByShareToken(first?.token ?? '');
    expect(found).toMatchObject({ businessId: shopA, invoice: { id: invoice.id } });
    expect(await store.findByShareToken('x'.repeat(32))).toBeNull();

    expect(await store.setPdf(shopA, invoice.id, { status: 'issued', paidPaise: 0 }, 'te', 'k1')).toBe(true);
    expect(await store.setPdf(shopB, invoice.id, { status: 'issued', paidPaise: 0 }, 'te', 'k1')).toBe(false);
    expect((await store.share(shopA, invoice.id))?.pdfs).toEqual({ en: null, hi: null, te: 'k1' });

    await store.cancel(shopA, invoice.id, null, at);
    expect(await store.setPdf(shopA, invoice.id, { status: 'issued', paidPaise: 0 }, 'en', 'k2')).toBe(false);
    expect((await store.share(shopA, invoice.id))?.pdfs).toEqual({ en: null, hi: null, te: null });
    // The link still opens the cancelled bill.
    expect((await store.findByShareToken(first?.token ?? ''))?.invoice.status).toBe('cancelled');
  });
});
