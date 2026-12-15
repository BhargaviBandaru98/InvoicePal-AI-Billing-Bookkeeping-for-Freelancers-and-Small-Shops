// The real MongoDB reminder store (D25): one answer per reminder even when two arrive at once, the bill's own
// schedule, shops saved before Phase 4, and every query limited to one business.
import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMongoAccountStore } from '../../src/data/accounts.js';
import { createMongoDeviceStore } from '../../src/data/devices.js';
import { createMongoInvoiceStore, type DraftFields } from '../../src/data/invoices.js';
import { createMongoMasterStore } from '../../src/data/masters.js';
import { connectMongo, disconnectMongo } from '../../src/data/mongo.js';
import { createMongoReminderStore } from '../../src/data/reminders.js';
import { invoiceTotals, lineAmounts } from '../../src/domain/invoice.js';

let mongo: StartedMongoDBContainer;

beforeAll(async () => {
  mongo = await new MongoDBContainer('mongo:8').start();
  await connectMongo(`${mongo.getConnectionString()}/invoicepal_reminders?directConnection=true`);
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
});

afterAll(async () => {
  await disconnectMongo();
  await mongo?.stop();
});

const shopA = new Types.ObjectId().toString();
const shopB = new Types.ObjectId().toString();
const at = new Date('2026-12-11T05:00:00Z');
const invoices = createMongoInvoiceStore();
const masters = createMongoMasterStore();
const reminders = createMongoReminderStore();
let keys = 0;

async function bill(customerId: string | null, dueDate: string) {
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
    dueDate,
    customerId,
    customer: customerId ? { name: 'Ravi', gstin: null, stateCode: '36', address: null } : null,
    placeOfSupply: '36',
    interState: false,
    lines,
    totals: invoiceTotals(lines),
    notes: null,
  };
  const { invoice } = await invoices.createDraft(shopA, `reminder-key-${String(++keys).padStart(6, '0')}`, fields);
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
  return issued.id;
}

describe('MongoDB device store (D26)', () => {
  it('keeps each device once, with the last shop that asked', async () => {
    const devices = createMongoDeviceStore();
    const one = { installationId: 'device-one-0001', language: 'en' as const };
    const two = { installationId: 'device-two-0002', language: 'hi' as const };
    await devices.save(shopA, one);
    await devices.save(shopA, { ...one, language: 'te' });
    await devices.save(shopA, two);
    expect(await devices.ofBusiness(shopA)).toEqual([two, { ...one, language: 'te' }]);
    expect(await devices.businessIds()).toEqual([shopA]);

    await devices.save(shopB, one);
    expect(await devices.ofBusiness(shopA)).toEqual([two]);
    expect((await devices.businessIds()).toSorted()).toEqual([shopA, shopB].toSorted());

    await devices.remove(shopA, [one.installationId, two.installationId]);
    expect(await devices.ofBusiness(shopA)).toEqual([]);
    expect(await devices.ofBusiness(shopB)).toEqual([one]);
  });
});

describe('MongoDB reminder store', () => {
  it('reads unpaid bills that have a customer, earliest due first, with what was sent', async () => {
    const customer = await masters.createCustomer(shopA, {
      name: 'Ravi',
      whatsapp: '9123456789',
      gstin: null,
      stateCode: '36',
      address: null,
      language: 'te',
      remindersOff: false,
    });
    const later = await bill(customer.id, '2026-12-20');
    const sooner = await bill(customer.id, '2026-12-18');
    await bill(null, '2026-12-15');
    const cancelled = await bill(customer.id, '2026-12-16');
    await invoices.cancel(shopA, cancelled, null, at);

    // Two taps at once: one answer.
    await Promise.all([
      reminders.record(shopA, sooner, { daysFromDue: 0, status: 'sent', at }),
      reminders.record(shopA, sooner, { daysFromDue: 0, status: 'sent', at }),
    ]);
    await reminders.record(shopA, sooner, { daysFromDue: 0, status: 'skipped', at });

    const found = await reminders.unpaidBills(shopA);
    expect(found.map((b) => b.id)).toEqual([sooner, later]);
    expect(found[0]).toEqual({
      id: sooner,
      status: 'issued',
      number: expect.any(String),
      invoiceDate: '2026-12-11',
      dueDate: '2026-12-18',
      language: 'te',
      totalPaise: 23600,
      paidPaise: 0,
      own: null,
      customer: { name: 'Ravi', whatsapp: '9123456789', language: 'te', remindersOff: false },
      records: [{ daysFromDue: 0, status: 'sent', at }],
    });
    expect(await reminders.unpaidBills(shopB)).toEqual([]);
    expect(await reminders.bill(shopB, sooner)).toBeNull();

    const own = { enabled: true, daysFromDue: [2, 5] };
    expect(await reminders.setSchedule(shopB, later, own)).toBe(false);
    expect(await reminders.setSchedule(shopA, cancelled, own)).toBe(false);
    expect(await reminders.setSchedule(shopA, later, own)).toBe(true);
    expect((await reminders.bill(shopA, later))?.own).toEqual(own);
    expect(await reminders.setSchedule(shopA, later, null)).toBe(true);
    expect((await reminders.bill(shopA, later))?.own).toBeNull();
  });

  it('gives a shop saved before Phase 4 the usual days', async () => {
    const { insertedId } = await mongoose.model('Business').collection.insertOne({
      ownerId: new Types.ObjectId(),
      name: 'Old shop',
      address: { line1: '1 Road', city: 'Hyderabad', pincode: '500001' },
      stateCode: '36',
      gstType: 'unregistered',
      gstin: null,
      invoicePrefix: 'INV',
      language: 'te',
      reminderDefaults: { enabled: true },
    });
    expect((await createMongoAccountStore().getBusiness(insertedId.toString()))?.reminderDefaults).toEqual({
      enabled: true,
      daysFromDue: [-1, 0, 3, 7],
    });
  });
});
