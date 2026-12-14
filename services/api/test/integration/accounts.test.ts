// The real MongoDB account store: setup runs in a transaction, one business per owner,
// and every lookup is by owner, so one owner cannot reach another's business.
import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMongoAccountStore, TERMS_VERSION, type SetupInput } from '../../src/data/accounts.js';
import { connectMongo, disconnectMongo } from '../../src/data/mongo.js';
import { testGstin } from '../fakes.js';

let mongo: StartedMongoDBContainer;

beforeAll(async () => {
  mongo = await new MongoDBContainer('mongo:8').start();
  await connectMongo(`${mongo.getConnectionString()}/invoicepal_accounts?directConnection=true`);
  // Unique indexes must exist before the duplicate checks below.
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
});

afterAll(async () => {
  await disconnectMongo();
  await mongo?.stop();
});

const setup = (): SetupInput => ({
  name: 'Lakshmi Kirana',
  address: { line1: '12-3 Main Road', city: 'Hyderabad', pincode: '500001' },
  stateCode: '36',
  gstType: 'regular',
  gstin: testGstin('36'),
  billPhone: '9876543210',
  billLine: 'FSSAI 12345678901234',
  invoicePrefix: 'INV',
  language: 'te',
  reminderDefaults: { enabled: true, daysFromDue: [-1, 0, 3, 7] },
  monthStartDay: 1, keepBills: 'eight_years', keepBillsYears: null,
  billStyle: { layout: 'plain', color: 'black', font: 'sans', heading: null },
  ownerPhone: '9876543210',
  appLanguage: 'te',
});

describe('MongoDB account store', () => {
  const store = createMongoAccountStore();

  it('creates a user once per Firebase account', async () => {
    const first = await store.ensureUser({ uid: 'uid-a', name: 'A', email: 'a@example.com', emailVerified: true });
    const again = await store.ensureUser({ uid: 'uid-a', name: 'A renamed', email: 'a@example.com', emailVerified: true });
    expect(again.id).toBe(first.id);
    expect(again.name).toBe('A renamed');
    expect(again.appLanguage).toBe('en');
  });

  it('sets up the business, phone, language and consent together', async () => {
    const owner = await store.ensureUser({ uid: 'uid-b', name: 'B', email: null, emailVerified: true });
    const result = await store.setUpBusiness(owner.id, setup());
    expect(result?.business.name).toBe('Lakshmi Kirana');
    expect(result?.user).toMatchObject({ phone: '9876543210', appLanguage: 'te' });
    const raw = await mongoose.model('User').findById(owner.id).lean<{ termsVersion: string }>();
    expect(raw?.termsVersion).toBe(TERMS_VERSION);
  });

  it('refuses a second business for the same owner and leaves the first untouched', async () => {
    const owner = await store.ensureUser({ uid: 'uid-c', name: 'C', email: null, emailVerified: true });
    await store.setUpBusiness(owner.id, setup());
    expect(await store.setUpBusiness(owner.id, { ...setup(), name: 'Second' })).toBeNull();
    expect((await store.findBusiness(owner.id))?.name).toBe('Lakshmi Kirana');
  });

  it("keeps each owner's business separate", async () => {
    const a = await store.ensureUser({ uid: 'uid-d', name: 'D', email: null, emailVerified: true });
    const b = await store.ensureUser({ uid: 'uid-e', name: 'E', email: null, emailVerified: true });
    await store.setUpBusiness(a.id, setup());
    expect(await store.findBusiness(b.id)).toBeNull();
    expect(await store.updateBusiness(b.id, { ...setup(), name: 'Hijack' })).toBeNull();
    expect((await store.findBusiness(a.id))?.name).toBe('Lakshmi Kirana');
  });

  it('replaces the address as a whole on update', async () => {
    const owner = await store.ensureUser({ uid: 'uid-f', name: 'F', email: null, emailVerified: true });
    await store.setUpBusiness(owner.id, { ...setup(), address: { line1: 'X', line2: 'Near temple', city: 'Y', pincode: '500002' } });
    const { ownerPhone, appLanguage, ...fields } = setup();
    const updated = await store.updateBusiness(owner.id, fields);
    expect(updated?.address).toEqual({ line1: '12-3 Main Road', city: 'Hyderabad', pincode: '500001' });
  });
});
