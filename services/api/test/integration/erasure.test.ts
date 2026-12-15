// Deleting for good in the real MongoDB (D36): a whole shop, and bills past the years it keeps them.
import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createMongoAccountStore, type KeepBills } from '../../src/data/accounts.js';
import { createMongoErasureStore } from '../../src/data/erasure.js';
import { createMongoLedgerStore } from '../../src/data/ledger.js';
import { connectMongo, disconnectMongo } from '../../src/data/mongo.js';

let mongo: StartedMongoDBContainer;

beforeAll(async () => {
  mongo = await new MongoDBContainer('mongo:8').start();
  await connectMongo(`${mongo.getConnectionString()}/invoicepal_erasure?directConnection=true`);
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
});

afterAll(async () => {
  await disconnectMongo();
  await mongo?.stop();
});

beforeEach(async () => {
  for (const model of Object.values(mongoose.models)) await model.deleteMany({});
});

const accounts = createMongoAccountStore();
const erasure = createMongoErasureStore();
const ledger = createMongoLedgerStore();
let next = 0;

async function shop(uid: string, keepBills: KeepBills = 'eight_years', keepBillsYears: number | null = null) {
  const user = await accounts.ensureUser({ uid, name: uid, email: `${uid}@example.com`, emailVerified: true });
  const made = await accounts.setUpBusiness(user.id, {
    name: uid,
    address: { line1: '1 Road', city: 'Hyderabad', pincode: '500001' },
    stateCode: '36',
    gstType: 'unregistered',
    gstin: null,
    billPhone: null,
    billLine: null,
    invoicePrefix: 'INV',
    language: 'en',
    reminderDefaults: { enabled: true, daysFromDue: [0] },
    monthStartDay: 1,
    keepBills,
    keepBillsYears,
    billStyle: { layout: 'plain', color: 'black', font: 'sans', heading: null },
    ownerPhone: '9876543210',
    appLanguage: 'en',
  });
  if (!made) throw new Error('no shop');
  return { userId: user.id, businessId: made.business.id };
}

const customer = async (businessId: string) =>
  (
    await mongoose.model('Customer').create({ businessId, name: 'Ravi', stateCode: '36', language: 'en', archived: false })
  )._id.toString();

const bill = async (businessId: string, customerId: string | null, invoiceDate: string, totalPaise: number, status = 'issued') => {
  const n = ++next;
  const doc = await mongoose.model('Invoice').create({
    businessId,
    customerId,
    status,
    docType: 'bill_of_supply',
    number: `INV/${n}`,
    invoiceDate,
    dueDate: invoiceDate,
    placeOfSupply: '36',
    interState: false,
    totals: { taxablePaise: totalPaise, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, subtotalPaise: totalPaise, roundOffPaise: 0, totalPaise },
    idempotencyKey: `bill-${n}`,
    issuedAt: new Date(`${invoiceDate}T05:00:00Z`),
  });
  return doc._id.toString();
};

const pay = (businessId: string, to: { customerId: string | null; invoiceId: string | null }, amountPaise: number, date: string) =>
  ledger.record(businessId, `pay-${++next}`, { ...to, kind: 'payment', amountPaise, date, mode: 'cash', note: null });

describe('deleting an account', () => {
  it('finds it on its day, not before, and not when the owner changed their mind', async () => {
    const { userId, businessId } = await shop('a');
    await shop('b');
    expect(await erasure.accountsDue('2027-01-13')).toEqual([]);
    expect((await accounts.setDeletionDate(userId, '2027-01-13')).deletionDate).toBe('2027-01-13');
    // Asking again keeps the first date.
    expect((await accounts.setDeletionDate(userId, '2027-02-20')).deletionDate).toBe('2027-01-13');
    expect(await erasure.accountsDue('2027-01-12')).toEqual([]);
    expect(await erasure.accountsDue('2027-01-13')).toEqual([{ userId, uid: 'a', businessId }]);
    await accounts.setDeletionDate(userId, null);
    expect(await erasure.accountsDue('2027-01-13')).toEqual([]);
  });

  it('leaves nothing of the shop in any collection, and everything of the other one', async () => {
    const a = await shop('a');
    const b = await shop('b');
    // One record of each shop in every collection that has a businessId, whatever its other fields are.
    const models = Object.values(mongoose.models).filter((m) => m.schema.path('businessId'));
    expect(models.length).toBeGreaterThanOrEqual(12);
    for (const { businessId } of [a, b]) {
      for (const model of models) {
        const n = String(++next);
        await model.collection.insertOne({
          businessId: new Types.ObjectId(businessId),
          idempotencyKey: n,
          installationId: n,
          series: n,
          month: n,
          invoiceId: new Types.ObjectId(),
        });
      }
    }
    await erasure.eraseRecords(a.businessId);
    await erasure.eraseBusiness(a.businessId);
    await erasure.eraseUser(a.userId);
    for (const model of models) {
      expect(await model.countDocuments({ businessId: new Types.ObjectId(a.businessId) }), model.modelName).toBe(0);
      expect(await model.countDocuments({ businessId: new Types.ObjectId(b.businessId) }), model.modelName).toBe(1);
    }
    expect(await accounts.getBusiness(a.businessId)).toBeNull();
    expect(await accounts.findBusiness(a.userId)).toBeNull();
    expect(await accounts.getBusiness(b.businessId)).not.toBeNull();
    expect(await mongoose.model('User').countDocuments({})).toBe(1);
  });
});

describe('bills past the years the shop keeps them', () => {
  it('finds only paid and cancelled ones, by the choice of each shop', async () => {
    const eight = await shop('eight');
    const ten = await shop('ten', 'ten_years');
    const always = await shop('always', 'always');
    const old: Record<string, string> = {};
    for (const [name, { businessId }] of Object.entries({ eight, ten, always })) {
      old[name] = await bill(businessId, null, '2026-04-01', 100, 'paid');
      await bill(businessId, null, '2026-04-01', 100, 'issued');
      await bill(businessId, null, '2026-04-02', 100, 'cancelled');
    }
    const found = async (today: string) => (await erasure.oldBills(today)).map((b) => b.invoiceId);
    expect(await found('2034-04-01')).toEqual([]);
    expect(await found('2034-04-02')).toEqual([old['eight']]);
    expect(await found('2036-04-02')).toHaveLength(3);
    // The owner's own number counts instead of always.
    const own = await shop('own', 'always', 9);
    const nine = await bill(own.businessId, null, '2026-04-01', 100, 'paid');
    expect(await found('2035-04-01')).not.toContain(nine);
    expect(await found('2035-04-02')).toContain(nine);
    // A shop set up before D36 has no choice saved: eight years.
    await mongoose.model('Business').collection.updateOne({ _id: new Types.ObjectId(ten.businessId) }, { $unset: { keepBills: 1 } });
    expect(await found('2034-04-02')).toEqual([old['eight'], old['ten']]);
  });

  it('keeps what the customer owes right, also when money was paid without naming a bill', async () => {
    const { businessId } = await shop('a');
    const customerId = await customer(businessId);
    const first = await bill(businessId, customerId, '2026-04-01', 10_000);
    await bill(businessId, customerId, '2033-04-01', 5_000);
    await pay(businessId, { customerId: null, invoiceId: first }, 4_000, '2026-04-02');
    await pay(businessId, { customerId, invoiceId: null }, 7_000, '2026-04-03');
    const before = await ledger.ledger(businessId, customerId);
    expect(before).toMatchObject({ balancePaise: 4_000, oldestUnpaidDate: '2033-04-01' });
    expect((await mongoose.model('Invoice').findById(first).lean<{ status: string }>())?.status).toBe('paid');
    await mongoose.model('StockMovement').create({ businessId, itemId: new Types.ObjectId(), qtyChange: -1, reason: 'sale', refId: first });
    await mongoose.model('Reminder').create({ businessId, invoiceId: first, daysFromDue: 0, status: 'sent', at: new Date() });

    expect(await erasure.oldBills('2034-06-01')).toEqual([{ businessId, invoiceId: first, captureFileKey: null }]);
    await erasure.eraseBill(businessId, first);
    // Again, as a job that is tried again does.
    await erasure.eraseBill(businessId, first);

    const after = await ledger.ledger(businessId, customerId);
    expect(after).toMatchObject({ balancePaise: 4_000, oldestUnpaidDate: '2033-04-01' });
    expect(after?.entries.map((e) => [e.kind, e.amountPaise, e.paidPaise])).toEqual([
      ['bill', 5_000, 1_000],
      ['payment', 7_000, 0],
      ['udhaar', 6_000, 6_000],
    ]);
    expect(await mongoose.model('Invoice').countDocuments({ businessId })).toBe(1);
    expect(await mongoose.model('StockMovement').countDocuments({})).toBe(0);
    expect(await mongoose.model('Reminder').countDocuments({})).toBe(0);
    expect(await erasure.oldBills('2034-06-01')).toEqual([]);
  });

  it("never deletes another shop's bill, nor an unpaid one", async () => {
    const a = await shop('a');
    const b = await shop('b');
    const paid = await bill(a.businessId, null, '2026-04-01', 100, 'paid');
    const open = await bill(a.businessId, null, '2026-04-01', 100, 'issued');
    await erasure.eraseBill(b.businessId, paid);
    await erasure.eraseBill(a.businessId, open);
    expect(await mongoose.model('Invoice').countDocuments({})).toBe(2);
  });
});
