// The real MongoDB customer and item store: every query is limited to one business, names sort
// without regard to case, search text is never a pattern, and saving an item never changes stock.
import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMongoMasterStore, type ItemCreateFields } from '../../src/data/masters.js';
import { connectMongo, disconnectMongo } from '../../src/data/mongo.js';
import { StockMovementModel, type StockMovementDoc } from '../../src/data/stock-movements.js';

let mongo: StartedMongoDBContainer;

beforeAll(async () => {
  mongo = await new MongoDBContainer('mongo:8').start();
  await connectMongo(`${mongo.getConnectionString()}/invoicepal_masters?directConnection=true`);
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
});

afterAll(async () => {
  await disconnectMongo();
  await mongo?.stop();
});

const shopA = new Types.ObjectId().toString();
const shopB = new Types.ObjectId().toString();
const all = { includeArchived: false, limit: 50, offset: 0 };

const item = (name: string, extra: Partial<ItemCreateFields> = {}): ItemCreateFields => ({
  name,
  aliases: [],
  hsnSac: null,
  unit: 'KGS',
  ratePaise: 6000,
  rateIncludesTax: true,
  gstRate: 500,
  trackStock: false,
  lowStockAt: null,
  stockQty: 0,
  ...extra,
});

describe('MongoDB master store', () => {
  const store = createMongoMasterStore();

  it('keeps customers per business and sorts names without regard to case', async () => {
    for (const name of ['suresh', 'Anil', 'Ravi']) {
      await store.createCustomer(shopA, { name, whatsapp: null, gstin: null, stateCode: '36', address: null, language: 'te', remindersOff: false });
    }
    await store.createCustomer(shopB, { name: 'Other', whatsapp: null, gstin: null, stateCode: '27', address: null, language: 'en', remindersOff: false });

    const listA = await store.listCustomers(shopA, all);
    expect(listA.data.map((c) => c.name)).toEqual(['Anil', 'Ravi', 'suresh']);
    expect(listA.nextOffset).toBeNull();
    const first = listA.data[0];
    expect(first && (await store.getCustomer(shopB, first.id))).toBeNull();
  });

  it('saves a customer as a whole, clearing fields and archiving', async () => {
    const created = await store.createCustomer(shopA, {
      name: 'Kiran',
      whatsapp: '9123456789',
      gstin: null,
      stateCode: '36',
      address: { line1: '1 Lane', city: 'Hyderabad', pincode: '500001' },
      language: 'te',
      remindersOff: false,
    });
    const saved = await store.saveCustomer(shopA, created.id, {
      ...created,
      whatsapp: null,
      address: null,
      archived: true,
    });
    expect(saved).toMatchObject({ whatsapp: null, address: null, archived: true });
    expect((await store.listCustomers(shopA, { ...all, q: 'kir' })).data).toEqual([]);
    expect((await store.listCustomers(shopA, { ...all, q: 'kir', includeArchived: true })).data).toHaveLength(1);
    expect(await store.saveCustomer(shopB, created.id, { ...created, archived: false })).toBeNull();
  });

  it('pages through items', async () => {
    for (const name of ['Dal', 'Atta', 'Ghee']) await store.createItem(shopA, item(name));
    const first = await store.listItems(shopA, { ...all, limit: 2 });
    expect(first.data.map((i) => i.name)).toEqual(['Atta', 'Dal']);
    expect(first.nextOffset).toBe(2);
    const second = await store.listItems(shopA, { ...all, limit: 2, offset: 2 });
    expect(second.data.map((i) => i.name)).toEqual(['Ghee']);
    expect(second.nextOffset).toBeNull();
  });

  it('finds items by alias in any script; search text is not a pattern', async () => {
    await store.createItem(shopA, item('Rice', { aliases: ['chawal', 'चावल', 'బియ్యం'] }));
    for (const q of ['CHAW', 'चाव', 'బియ్య']) {
      expect((await store.listItems(shopA, { ...all, q })).data.map((i) => i.name), q).toEqual(['Rice']);
    }
    expect((await store.listItems(shopA, { ...all, q: '.*' })).data).toEqual([]);
  });

  it('never changes stock when an item is saved', async () => {
    const created = await store.createItem(shopA, item('Sugar', { trackStock: true, stockQty: 25_500, lowStockAt: 5_000 }));
    const { id, stockQty, ...fields } = created;
    const saved = await store.saveItem(shopA, id, { ...fields, ratePaise: 4800, lowStockAt: null });
    expect(saved).toMatchObject({ ratePaise: 4800, lowStockAt: null, stockQty: 25_500 });
    expect(stockQty).toBe(25_500);
  });

  it('changes stock by hand once per key, even at the same moment, and keeps each change (D32)', async () => {
    const shop = new Types.ObjectId().toString();
    const rice = await store.createItem(shop, item('Rice', { trackStock: true, stockQty: 5000, lowStockAt: 2000 }));
    const loose = await store.createItem(shop, item('Loose'));
    expect((await store.adjustStock(shop, rice.id, 'key-add', { action: 'add', qty: 3000 }))?.stockQty).toBe(8000);
    expect((await store.adjustStock(shop, rice.id, 'key-add', { action: 'add', qty: 3000 }))?.stockQty).toBe(8000);
    await Promise.all(['k1', 'k1', 'k2'].map((k) => store.adjustStock(shop, rice.id, k, { action: 'remove', qty: 1000 })));
    expect((await store.getItem(shop, rice.id))?.stockQty).toBe(6000);
    expect(await store.countLowStock(shop)).toBe(0);
    expect((await store.adjustStock(shop, rice.id, 'key-count', { action: 'count', qty: 2000 }))?.stockQty).toBe(2000);
    const rows = await (StockMovementModel as mongoose.Model<StockMovementDoc>).find({ itemId: rice.id }).sort({ qtyChange: 1 }).lean();
    expect(rows.map((r) => [r.qtyChange, r.reason, r.refId])).toEqual([
      [-4000, 'manual', null],
      [-1000, 'manual', null],
      [-1000, 'manual', null],
      [3000, 'manual', null],
    ]);

    expect(await store.adjustStock(shop, loose.id, 'key-loose', { action: 'add', qty: 1000 })).toBeNull();
    expect(await store.adjustStock(shopB, rice.id, 'key-other', { action: 'add', qty: 1000 })).toBeNull();
    expect(await store.countLowStock(shop)).toBe(1);
    expect((await store.listItems(shop, { ...all, lowStock: true })).data.map((i) => i.name)).toEqual(['Rice']);
    expect((await store.listItems(shop, { ...all, q: 'loose', lowStock: true })).data).toEqual([]);
  });
});
