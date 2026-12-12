import { pino } from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { createApp } from '../../src/http/app.js';
import { fakeAccounts, memoryStores, pdfDeps, testGstin, validSetup } from '../fakes.js';

const logger = pino({ level: 'silent' });
const as = (uid: string) => ({ Authorization: `Bearer valid:${uid}` });

let app: Express;
beforeEach(async () => {
  app = createApp({ logger, version: 'test', checks: [], accounts: fakeAccounts(), ...memoryStores(), ...pdfDeps() });
  // Owner "a" has a business in Telangana whose bills are in Telugu.
  await request(app).post('/v1/business').set(as('a')).send(validSetup());
});

const rice = () => ({ name: 'Rice', unit: 'KGS', ratePaise: 6000, rateIncludesTax: true, gstRate: 500 });

describe('masters need sign-in and a business', () => {
  it('rejects requests without a token', async () => {
    expect((await request(app).get('/v1/customers')).status).toBe(401);
    expect((await request(app).post('/v1/items').send(rice())).status).toBe(401);
  });

  it('asks for business setup first', async () => {
    const res = await request(app).get('/v1/items').set(as('b'));
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('setup_required');
  });
});

describe('customers (FR-3.1)', () => {
  it('adds a customer with only name and state; language comes from the business', async () => {
    const res = await request(app).post('/v1/customers').set(as('a')).send({ name: 'Ravi', stateCode: '36' });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      name: 'Ravi',
      whatsapp: null,
      gstin: null,
      stateCode: '36',
      address: null,
      language: 'te',
      remindersOff: false,
      archived: false,
      balancePaise: 0,
      oldestUnpaidDate: null,
    });
  });

  it('requires name and state', async () => {
    const res = await request(app).post('/v1/customers').set(as('a')).send({ name: ' ' });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual(['name', 'stateCode']);
  });

  it('checks the GSTIN and that it belongs to the state', async () => {
    const wrongState = await request(app)
      .post('/v1/customers')
      .set(as('a'))
      .send({ name: 'Bulk Traders', stateCode: '27', gstin: testGstin('36') });
    expect(wrongState.status).toBe(400);
    expect(wrongState.body.error.details[0]).toMatchObject({ path: 'gstin' });

    const bad = testGstin('36').slice(0, 14) + 'X';
    const checksum = await request(app).post('/v1/customers').set(as('a')).send({ name: 'B', stateCode: '36', gstin: bad });
    expect(checksum.body.error.details[0].message).toMatch(/check digit/);

    const ok = await request(app)
      .post('/v1/customers')
      .set(as('a'))
      .send({ name: 'Bulk Traders', stateCode: '36', gstin: testGstin('36').toLowerCase() });
    expect(ok.status).toBe(201);
    expect(ok.body.gstin).toBe(testGstin('36'));
  });

  it('refuses a bad WhatsApp number and unknown fields', async () => {
    const res = await request(app)
      .post('/v1/customers')
      .set(as('a'))
      .send({ name: 'Ravi', stateCode: '36', whatsapp: '12345', nickname: 'R' });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual(['', 'whatsapp']);
  });

  it('saves the whole record, clears fields with null and archives', async () => {
    const created = await request(app)
      .post('/v1/customers')
      .set(as('a'))
      .send({ name: 'Ravi', stateCode: '36', whatsapp: '9876543210', address: { line1: '1 Lane', city: 'Hyderabad', pincode: '500001' } });
    const id = created.body.id as string;
    const saved = await request(app)
      .put(`/v1/customers/${id}`)
      .set(as('a'))
      .send({ name: 'Ravi Kumar', whatsapp: null, gstin: null, stateCode: '36', address: null, language: 'hi', remindersOff: false, archived: true });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ name: 'Ravi Kumar', whatsapp: null, address: null, language: 'hi', remindersOff: false, archived: true });

    // Archived customers leave the list but can still be read (they stay on old invoices).
    expect((await request(app).get('/v1/customers').set(as('a'))).body.data).toEqual([]);
    const all = await request(app).get('/v1/customers?includeArchived=true').set(as('a'));
    expect(all.body.data).toHaveLength(1);
    expect((await request(app).get(`/v1/customers/${id}`).set(as('a'))).body.name).toBe('Ravi Kumar');
  });

  it('needs every field on save', async () => {
    const created = await request(app).post('/v1/customers').set(as('a')).send({ name: 'Ravi', stateCode: '36' });
    const res = await request(app).put(`/v1/customers/${created.body.id}`).set(as('a')).send({ name: 'Ravi' });
    expect(res.status).toBe(400);
  });

  it('searches by name in any case, or by number, sorted by name', async () => {
    for (const name of ['suresh', 'Anil', 'Ravi']) {
      await request(app).post('/v1/customers').set(as('a')).send({ name, stateCode: '36' });
    }
    await request(app).post('/v1/customers').set(as('a')).send({ name: 'Kiran', stateCode: '36', whatsapp: '9123456789' });
    const sorted = await request(app).get('/v1/customers').set(as('a'));
    expect(sorted.body.data.map((c: { name: string }) => c.name)).toEqual(['Anil', 'Kiran', 'Ravi', 'suresh']);
    const byName = await request(app).get('/v1/customers?q=RAV').set(as('a'));
    expect(byName.body.data.map((c: { name: string }) => c.name)).toEqual(['Ravi']);
    const byPhone = await request(app).get('/v1/customers?q=91234').set(as('a'));
    expect(byPhone.body.data.map((c: { name: string }) => c.name)).toEqual(['Kiran']);
  });

  it('pages through the list', async () => {
    for (const name of ['A', 'B', 'C']) await request(app).post('/v1/customers').set(as('a')).send({ name, stateCode: '36' });
    const first = await request(app).get('/v1/customers?limit=2').set(as('a'));
    expect(first.body).toMatchObject({ nextOffset: 2 });
    expect(first.body.data).toHaveLength(2);
    const second = await request(app).get('/v1/customers?limit=2&offset=2').set(as('a'));
    expect(second.body).toMatchObject({ nextOffset: null });
    expect(second.body.data.map((c: { name: string }) => c.name)).toEqual(['C']);
    expect((await request(app).get('/v1/customers?limit=500').set(as('a'))).status).toBe(400);
  });

  it('answers 404 for a malformed or unknown ID', async () => {
    expect((await request(app).get('/v1/customers/nope').set(as('a'))).body.error.code).toBe('not_found');
    expect((await request(app).get(`/v1/customers/${'f'.repeat(24)}`).set(as('a'))).status).toBe(404);
  });
});

describe('items (FR-3.2)', () => {
  it('adds an item with defaults', async () => {
    const res = await request(app).post('/v1/items').set(as('a')).send(rice());
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      name: 'Rice',
      aliases: [],
      hsnSac: null,
      unit: 'KGS',
      ratePaise: 6000,
      rateIncludesTax: true,
      gstRate: 500,
      trackStock: false,
      stockQty: 0,
      lowStockAt: null,
      archived: false,
    });
  });

  it('keeps aliases in any language, without repeats', async () => {
    const res = await request(app)
      .post('/v1/items')
      .set(as('a'))
      .send({ ...rice(), aliases: ['chawal', 'चावल', 'Chawal', ' బియ్యం '] });
    expect(res.body.aliases).toEqual(['chawal', 'चावल', 'బియ్యం']);
    for (const q of ['चाव', 'బియ్య']) {
      const found = await request(app).get(`/v1/items?q=${encodeURIComponent(q)}`).set(as('a'));
      expect(found.body.data.map((i: { name: string }) => i.name), q).toEqual(['Rice']);
    }
  });

  it('stores money, quantities and GST rate as whole numbers only', async () => {
    for (const bad of [{ ratePaise: 60.5 }, { gstRate: 18.5 }, { stockQty: 1.5 }, { ratePaise: -1 }, { gstRate: 10_001 }, { unit: 'kg' }]) {
      const res = await request(app).post('/v1/items').set(as('a')).send({ ...rice(), ...bad });
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
  });

  it('checks HSN/SAC length', async () => {
    expect((await request(app).post('/v1/items').set(as('a')).send({ ...rice(), hsnSac: '10063' })).status).toBe(400);
    expect((await request(app).post('/v1/items').set(as('a')).send({ ...rice(), hsnSac: '1006' })).status).toBe(201);
    expect((await request(app).post('/v1/items').set(as('a')).send({ ...rice(), hsnSac: '998713' })).status).toBe(201);
  });

  it('sets opening stock once; saving never changes it (D6)', async () => {
    const created = await request(app)
      .post('/v1/items')
      .set(as('a'))
      .send({ ...rice(), trackStock: true, stockQty: 25_500, lowStockAt: 5_000 });
    expect(created.body).toMatchObject({ stockQty: 25_500, lowStockAt: 5_000 });
    const update = {
      name: 'Sona Masoori Rice',
      aliases: ['chawal'],
      hsnSac: '1006',
      unit: 'KGS',
      ratePaise: 6500,
      rateIncludesTax: false,
      gstRate: 500,
      trackStock: true,
      lowStockAt: null,
      archived: false,
    };
    const withStock = await request(app).put(`/v1/items/${created.body.id}`).set(as('a')).send({ ...update, stockQty: 1 });
    expect(withStock.status).toBe(400);
    const saved = await request(app).put(`/v1/items/${created.body.id}`).set(as('a')).send(update);
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ ...update, stockQty: 25_500 });
  });

  it('searches names and aliases', async () => {
    await request(app).post('/v1/items').set(as('a')).send({ ...rice(), aliases: ['chawal'] });
    await request(app).post('/v1/items').set(as('a')).send({ ...rice(), name: 'Sugar', aliases: ['cheeni'] });
    const res = await request(app).get('/v1/items?q=CHAW').set(as('a'));
    expect(res.body.data.map((i: { name: string }) => i.name)).toEqual(['Rice']);
  });

  it('treats search text as text, not a pattern', async () => {
    await request(app).post('/v1/items').set(as('a')).send(rice());
    const res = await request(app).get(`/v1/items?q=${encodeURIComponent('.*')}`).set(as('a'));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });
});

describe('stock by hand and the low-stock alert (FR-9.1, FR-9.2, D32)', () => {
  let keys = 0;
  const adjust = (id: string, body: object, key = `stock-key-${String(++keys).padStart(8, '0')}`, uid = 'a') =>
    request(app).post(`/v1/items/${id}/stock-adjust`).set(as(uid)).set('Idempotency-Key', key).send(body);
  const add = async (over: object) => (await request(app).post('/v1/items').set(as('a')).send({ ...rice(), ...over })).body.id as string;
  const low = async () => ({
    count: (await request(app).get('/v1/dashboard').set(as('a'))).body.lowStockCount as number,
    names: ((await request(app).get('/v1/items?lowStock=true').set(as('a'))).body.data as { name: string }[]).map((i) => i.name),
  });

  it('adds, takes away and counts; a retry changes nothing more', async () => {
    const id = await add({ trackStock: true, stockQty: 5000 });
    expect((await adjust(id, { action: 'add', qty: 2500 }, 'same-key-00000001')).body).toMatchObject({ id, stockQty: 7500 });
    expect((await adjust(id, { action: 'add', qty: 2500 }, 'same-key-00000001')).body.stockQty).toBe(7500);
    // Below zero is allowed, as a sale may go below zero too (D13).
    expect((await adjust(id, { action: 'remove', qty: 8000 })).body.stockQty).toBe(-500);
    expect((await adjust(id, { action: 'count', qty: 0 })).body.stockQty).toBe(0);
  });

  it('checks the key, the quantity, the item and whose it is', async () => {
    const id = await add({ trackStock: true });
    const untracked = await add({ name: 'Loose' });
    expect((await request(app).post(`/v1/items/${id}/stock-adjust`).set(as('a')).send({ action: 'add', qty: 1 })).status).toBe(400);
    for (const body of [{ action: 'add', qty: 0 }, { action: 'remove', qty: -1 }, { action: 'set', qty: 1 }, { qty: 1 }, { action: 'add', qty: 1.5 }]) {
      expect((await adjust(id, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await adjust(untracked, { action: 'add', qty: 1000 })).body.error.code).toBe('invalid_state');
    expect((await adjust('f'.repeat(24), { action: 'add', qty: 1000 })).status).toBe(404);
    await request(app).post('/v1/business').set(as('b')).send(validSetup());
    expect((await adjust(id, { action: 'add', qty: 1000 }, undefined, 'b')).status).toBe(404);
  });

  it('counts and lists items at or below their level, and no others', async () => {
    const id = await add({ trackStock: true, stockQty: 2000, lowStockAt: 2000 });
    await add({ name: 'Dal', trackStock: true, stockQty: 2001, lowStockAt: 2000 });
    await add({ name: 'No level', trackStock: true, stockQty: 0 });
    await add({ name: 'Not tracked', lowStockAt: 5000 });
    expect(await low()).toEqual({ count: 1, names: ['Rice'] });
    await adjust(id, { action: 'add', qty: 1 });
    expect(await low()).toEqual({ count: 0, names: [] });
  });
});

describe('one business never sees another', () => {
  it('keeps customers and items per business', async () => {
    await request(app).post('/v1/business').set(as('b')).send({ ...validSetup(), name: 'Other Shop' });
    const customer = await request(app).post('/v1/customers').set(as('a')).send({ name: 'Ravi', stateCode: '36' });
    const item = await request(app).post('/v1/items').set(as('a')).send(rice());

    expect((await request(app).get('/v1/customers').set(as('b'))).body.data).toEqual([]);
    expect((await request(app).get('/v1/items').set(as('b'))).body.data).toEqual([]);
    expect((await request(app).get(`/v1/customers/${customer.body.id}`).set(as('b'))).status).toBe(404);
    const steal = await request(app)
      .put(`/v1/items/${item.body.id}`)
      .set(as('b'))
      .send({ name: 'x', aliases: [], hsnSac: null, unit: 'PCS', ratePaise: 1, rateIncludesTax: true, gstRate: 0, trackStock: false, lowStockAt: null, archived: true });
    expect(steal.status).toBe(404);
    expect((await request(app).get(`/v1/items/${item.body.id}`).set(as('a'))).body.name).toBe('Rice');
  });
});
