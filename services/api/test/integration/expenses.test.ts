// The real MongoDB expense store (D27): a retried request records the money once, the month's edges, the vendor's
// category from the expense saved last, and every query limited to one business.
import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMongoExpenseStore, type ExpenseFields } from '../../src/data/expenses.js';
import { connectMongo, disconnectMongo } from '../../src/data/mongo.js';

let mongo: StartedMongoDBContainer;

beforeAll(async () => {
  mongo = await new MongoDBContainer('mongo:8').start();
  await connectMongo(`${mongo.getConnectionString()}/invoicepal_expenses?directConnection=true`);
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
});

afterAll(async () => {
  await disconnectMongo();
  await mongo?.stop();
});

const store = createMongoExpenseStore();
let keys = 0;
const key = () => `expense-key-${String(++keys).padStart(6, '0')}`;
const newShop = () => new Types.ObjectId().toString();
const fields = (over: Partial<ExpenseFields> = {}): ExpenseFields => ({
  date: '2026-12-11',
  vendor: 'Sri Traders',
  amountPaise: 105_000,
  gstPaise: 5_000,
  category: 'stock_purchase',
  ownCategory: null,
  mode: 'upi',
  note: null,
  captureId: null,
  ...over,
});

describe('the expense store', () => {
  it('records the money once when the same request arrives twice at once', async () => {
    const shop = newShop();
    const k = key();
    const results = await Promise.all([store.create(shop, k, fields()), store.create(shop, k, fields())]);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(results[0]?.expense).toEqual(results[1]?.expense);
    expect(await store.between(shop, '2026-12-01', '2026-12-31')).toHaveLength(1);
  });

  it('lists the first and last day of a month, newest first, and no other month', async () => {
    const shop = newShop();
    for (const date of ['2026-10-31', '2026-11-01', '2026-11-30', '2026-12-01']) {
      await store.create(shop, key(), fields({ date }));
    }
    expect((await store.between(shop, '2026-11-01', '2026-11-30')).map((e) => e.date)).toEqual(['2026-11-30', '2026-11-01']);
  });

  it('edits, deletes, and offers vendors and own categories', async () => {
    const shop = newShop();
    const tea = fields({ vendor: 'Auto Anna', category: 'other', ownCategory: 'Tea' });
    const { expense } = await store.create(shop, key(), tea);
    await store.create(shop, key(), fields());
    await store.create(shop, key(), fields({ vendor: null, category: 'other', ownCategory: 'Gifts' }));
    expect((await store.vendors(shop)).map((v) => v.name)).toEqual(['Sri Traders', 'Auto Anna']);
    expect(await store.ownCategories(shop)).toEqual(['Gifts', 'Tea']);

    const changed = fields({ vendor: 'AUTO ANNA', category: 'transport', note: 'market', captureId: new Types.ObjectId().toString() });
    expect(await store.save(shop, expense.id, changed)).toEqual({ ...changed, id: expense.id });
    expect(await store.get(shop, expense.id)).toEqual({ ...changed, id: expense.id });
    expect(await store.vendors(shop)).toEqual([
      { name: 'AUTO ANNA', category: 'transport', ownCategory: null },
      { name: 'Sri Traders', category: 'stock_purchase', ownCategory: null },
    ]);
    expect(await store.ownCategories(shop)).toEqual(['Gifts']);
    expect(await store.remove(shop, expense.id)).toBe(true);
    expect(await store.remove(shop, expense.id)).toBe(false);
    expect((await store.vendors(shop)).map((v) => v.name)).toEqual(['Sri Traders']);
  });

  it('keeps every business to its own expenses', async () => {
    const [mine, other] = [newShop(), newShop()];
    const { expense } = await store.create(mine, key(), fields({ category: 'other', ownCategory: 'Tea' }));
    expect(await store.get(other, expense.id)).toBeNull();
    expect(await store.save(other, expense.id, fields())).toBeNull();
    expect(await store.remove(other, expense.id)).toBe(false);
    expect(await store.between(other, '2026-12-01', '2026-12-31')).toEqual([]);
    expect(await store.vendors(other)).toEqual([]);
    expect(await store.ownCategories(other)).toEqual([]);
    expect(await store.get(mine, expense.id)).not.toBeNull();
  });
});
