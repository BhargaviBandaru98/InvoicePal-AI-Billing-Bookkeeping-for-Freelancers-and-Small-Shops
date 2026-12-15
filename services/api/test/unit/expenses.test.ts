import type { Express } from 'express';
import { pino } from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { expenseTotals } from '../../src/domain/expenses.js';
import { createApp } from '../../src/http/app.js';
import { fakeAccounts, memoryStores, pdfDeps, validSetup } from '../fakes.js';

const as = (uid: string) => ({ Authorization: `Bearer valid:${uid}` });
let app: Express;
let now: Date;
let keys = 0;
const key = () => `expense-key-${String(++keys).padStart(6, '0')}`;

const fields = {
  date: '2026-12-11',
  vendor: 'Sri Traders',
  amountPaise: 105_000,
  gstPaise: 5_000,
  category: 'stock_purchase',
  ownCategory: null,
  mode: 'upi',
  note: null,
  captureId: null,
};
const add = (over: object = {}, k = key()) =>
  request(app).post('/v1/expenses').set(as('a')).set('Idempotency-Key', k).send({ ...fields, ...over });
const put = (id: string, over: object = {}, uid = 'a') =>
  request(app).put(`/v1/expenses/${id}`).set(as(uid)).send({ ...fields, ...over });
const del = (id: string, uid = 'a') => request(app).delete(`/v1/expenses/${id}`).set(as(uid));
const get = (path: string, uid = 'a') => request(app).get(`/v1${path}`).set(as(uid));

beforeEach(async () => {
  now = new Date('2026-12-11T05:00:00Z'); // 10:30 in India
  app = createApp({
    logger: pino({ level: 'silent' }),
    version: 'test',
    checks: [],
    accounts: fakeAccounts(),
    ...memoryStores(() => now),
    ...pdfDeps(),
    now: () => now,
  });
  for (const uid of ['a', 'b']) await request(app).post('/v1/business').set(as(uid)).send(validSetup());
});

describe('expenseTotals', () => {
  it('adds up the month and each category, the largest first', () => {
    const e = (category: 'rent' | 'other', ownCategory: string | null, amountPaise: number, gstPaise = 0) => ({
      category,
      ownCategory,
      amountPaise,
      gstPaise,
    });
    const rows = [e('other', null, 100), e('rent', null, 900, 90), e('other', 'Tea', 300), e('other', 'Tea', 50, 5)];
    expect(expenseTotals(rows)).toEqual({
      totalPaise: 1350,
      gstPaise: 95,
      categories: [
        { category: 'rent', ownCategory: null, amountPaise: 900, count: 1 },
        { category: 'other', ownCategory: 'Tea', amountPaise: 350, count: 2 },
        { category: 'other', ownCategory: null, amountPaise: 100, count: 1 },
      ],
    });
    expect(expenseTotals([])).toEqual({ totalPaise: 0, gstPaise: 0, categories: [] });
  });
});

describe('adding an expense (FR-6.1)', () => {
  it('needs sign-in, a business and an Idempotency-Key', async () => {
    expect((await request(app).get('/v1/expenses')).status).toBe(401);
    expect((await get('/expense-choices', 'nobody')).body.error.code).toBe('setup_required');
    const res = await request(app).post('/v1/expenses').set(as('a')).send(fields);
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('Idempotency-Key');
  });

  it('saves every field, and once when the request is sent again', async () => {
    const k = key();
    const first = await add({ vendor: '  Sri   Traders ', note: ' 10 bags ' }, k);
    expect(first.status).toBe(201);
    expect(first.body).toEqual({ ...fields, stockLines: [], note: '10 bags', id: expect.any(String) });
    const again = await add({}, k);
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
    expect((await get('/expenses')).body.expenses).toHaveLength(1);
    expect((await get(`/expenses/${first.body.id}`)).body).toEqual(first.body);
  });

  it.each([
    ['a date after today in India', { date: '2026-12-12' }, 'date'],
    ['a date that does not exist', { date: '2026-02-30' }, 'date'],
    ['no amount', { amountPaise: 0 }, 'amountPaise'],
    ['a fraction of a paisa', { amountPaise: 10.5 }, 'amountPaise'],
    ['GST as large as the amount', { gstPaise: 105_000 }, 'gstPaise'],
    ['a category not on the list', { category: 'tea' }, 'category'],
    ['an own category beside a fixed one', { ownCategory: 'Tea' }, 'ownCategory'],
    ['no payment mode', { mode: null }, 'mode'],
  ])('refuses %s', async (_name, over, path) => {
    const res = await add(over);
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toContain(path);
  });

  it('takes today in India while it is still yesterday in UTC', async () => {
    now = new Date('2026-12-11T19:00:00Z'); // 00:30 on the 12th in India
    expect((await add({ date: '2026-12-12' })).status).toBe(201);
  });
});

describe('the month (FR-6.1)', () => {
  it('lists one month, newest first, with its totals; this month when none is asked for', async () => {
    await add({ date: '2026-12-01', category: 'rent', vendor: null, amountPaise: 800_000, gstPaise: 0 });
    await add({ date: '2026-12-11' });
    await add({ date: '2026-11-30', amountPaise: 1_000, gstPaise: 0 });
    const res = (await get('/expenses')).body;
    expect(res).toMatchObject({ month: '2026-12', totalPaise: 905_000, gstPaise: 5_000 });
    expect(res.expenses.map((e: { date: string }) => e.date)).toEqual(['2026-12-11', '2026-12-01']);
    expect(res.categories.map((c: { category: string }) => c.category)).toEqual(['rent', 'stock_purchase']);
    expect((await get('/expenses?month=2026-11')).body).toMatchObject({ month: '2026-11', totalPaise: 1_000 });
    expect((await get('/expenses?month=2026-13')).status).toBe(400);
  });
});

describe('editing and deleting (D27)', () => {
  it('replaces the whole expense, and deletes it for good', async () => {
    const { id } = (await add({ note: 'wrong' })).body;
    const change = { date: '2026-11-30', vendor: null, gstPaise: 0, mode: 'cash' };
    const saved = await put(id, change);
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({ ...fields, stockLines: [], ...change, id });
    expect((await put(id, { date: '2026-12-12' })).status).toBe(400);
    expect((await del(id)).status).toBe(204);
    expect((await del(id)).status).toBe(404);
    expect((await get(`/expenses/${id}`)).status).toBe(404);
    expect((await put(id)).status).toBe(404);
  });

  it("never reaches another business's expenses", async () => {
    const { id } = (await add({ category: 'other', ownCategory: 'Tea' })).body;
    expect((await get(`/expenses/${id}`, 'b')).status).toBe(404);
    expect((await put(id, {}, 'b')).status).toBe(404);
    expect((await del(id, 'b')).status).toBe(404);
    expect((await get('/expenses', 'b')).body.expenses).toEqual([]);
    expect((await get('/expense-choices', 'b')).body).toEqual({ vendors: [], ownCategories: [] });
    expect((await get(`/expenses/${id}`)).status).toBe(200);
  });
});

describe('stock from a purchase (D39)', () => {
  const addItem = async (uid: string) =>
    (
      await request(app).post('/v1/items').set(as(uid)).send({
        name: 'Rice', unit: 'KGS', ratePaise: 6050, rateIncludesTax: true, gstRate: 0, trackStock: true, stockQty: 5000,
      })
    ).body as { id: string };
  const stockOf = async (id: string) => (await get(`/items/${id}`)).body.stockQty as number;

  it('raises stock, keeps the item name, and gives it back on delete; an older app changes nothing', async () => {
    const rice = await addItem('a');
    const added = await add({ stockLines: [{ itemId: rice.id, qty: 25000 }] });
    expect(added.status).toBe(201);
    expect(added.body.stockLines).toEqual([{ itemId: rice.id, name: 'Rice', unit: 'KGS', qty: 25000 }]);
    expect(await stockOf(rice.id)).toBe(30000);
    expect((await put(added.body.id)).body.stockLines).toHaveLength(1);
    expect(await stockOf(rice.id)).toBe(30000);
    await put(added.body.id, { stockLines: [{ itemId: rice.id, qty: 1000 }] });
    expect(await stockOf(rice.id)).toBe(6000);
    await del(added.body.id);
    expect(await stockOf(rice.id)).toBe(5000);
  });

  it("refuses lines on another category, an item twice, or another shop's item", async () => {
    const rice = await addItem('a');
    const theirs = await addItem('b');
    const line = { itemId: rice.id, qty: 1000 };
    expect((await add({ category: 'rent', stockLines: [line] })).body.error.details[0].path).toBe('stockLines');
    expect((await add({ stockLines: [line, line] })).status).toBe(400);
    expect((await add({ stockLines: [{ ...line, qty: 0 }] })).status).toBe(400);
    expect((await add({ stockLines: [{ itemId: theirs.id, qty: 1000 }] })).body.error.details[0].path).toBe('stockLines.0.itemId');
    expect(await stockOf(rice.id)).toBe(5000);
  });
});

describe('what the form offers (FR-6.2, FR-6.3)', () => {
  it("remembers a vendor's category from the expense saved last, so a correction counts", async () => {
    const first = (await add({ vendor: 'Auto Anna', category: 'other' })).body;
    await add({ vendor: 'Sri Traders' });
    const vendors = async () => (await get('/expense-choices')).body.vendors;
    expect(await vendors()).toEqual([
      { name: 'Sri Traders', category: 'stock_purchase', ownCategory: null },
      { name: 'Auto Anna', category: 'other', ownCategory: null },
    ]);
    await put(first.id, { vendor: 'auto anna', category: 'transport' });
    expect((await vendors())[0]).toEqual({ name: 'auto anna', category: 'transport', ownCategory: null });
    expect(await vendors()).toHaveLength(2);
  });

  it("keeps one spelling of the owner's own category, for as long as an expense uses it", async () => {
    const tea = (await add({ category: 'other', ownCategory: 'Tea and snacks' })).body;
    const again = (await add({ category: 'other', ownCategory: 'tea  AND snacks' })).body;
    expect(again.ownCategory).toBe('Tea and snacks');
    expect((await get('/expenses')).body.categories).toEqual([
      { category: 'other', ownCategory: 'Tea and snacks', amountPaise: 210_000, count: 2 },
    ]);
    expect((await get('/expense-choices')).body.ownCategories).toEqual(['Tea and snacks']);
    for (const { id } of [tea, again]) await del(id);
    expect((await get('/expense-choices')).body.ownCategories).toEqual([]);
  });
});
