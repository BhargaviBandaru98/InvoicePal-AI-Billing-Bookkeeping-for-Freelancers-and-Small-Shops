import { readFileSync } from 'node:fs';
import type { Express } from 'express';
import type { Redis } from 'ioredis';
import { pino } from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { z } from 'zod';
import { createS3FileStore } from '../../src/files/store.js';
import { createApp } from '../../src/http/app.js';
import { createRedisRateLimiter, type RateLimiter } from '../../src/http/rate-limit.js';
import { fakeAccounts, memoryStores, pdfDeps, validSetup } from '../fakes.js';

// The security review of Phase 6 (D35). The routes come from the contract, so a new one is tested here by itself, and
// one that takes an ID fails until it is listed below.

const contract = z
  .object({ paths: z.record(z.string(), z.record(z.string(), z.unknown())) })
  .parse(parse(readFileSync(new URL('../../../../packages/contract/openapi.yaml', import.meta.url), 'utf8')));
const METHODS = ['get', 'post', 'put', 'delete', 'patch'] as const;
type Route = { method: (typeof METHODS)[number]; path: string; secured: boolean };
const routes: Route[] = Object.entries(contract.paths).flatMap(([path, operations]) =>
  METHODS.filter((m) => m in operations).map((method) => {
    const { security } = z.object({ security: z.array(z.unknown()).optional() }).parse(operations[method]);
    return { method, path, secured: (security?.length ?? 0) > 0 };
  }),
);

const now = new Date('2026-12-18T05:00:00Z');
const as = (uid: string) => ({ Authorization: `Bearer valid:${uid}` });
let app: Express;
let lines: string[];
let limited: string[];
let rateLimit: RateLimiter;

const newApp = () =>
  createApp({
    logger: pino({ level: 'info' }, { write: (line: string) => void lines.push(line) }),
    version: 'test',
    checks: [],
    accounts: fakeAccounts({ rateLimit: (...args) => rateLimit(...args) }),
    ...memoryStores(() => now),
    ...pdfDeps(),
    now: () => now,
  });

beforeEach(async () => {
  lines = [];
  limited = [];
  rateLimit = async (key) => {
    limited.push(key);
    return 0;
  };
  app = newApp();
  for (const uid of ['a', 'b']) await request(app).post('/v1/business').set(as(uid)).send(validSetup());
});

let keys = 0;
const key = () => ({ 'Idempotency-Key': `security-key-${String(++keys).padStart(8, '0')}` });
const call = (uid: string | null, method: Route['method'], path: string, body?: object) => {
  const agent = request(app);
  const sent = agent[method](`/v1${path}`).set(uid === null ? {} : as(uid)).set(key());
  return body ? sent.send(body) : sent;
};

const customer = { name: 'Marker Ravi', whatsapp: '9000000001', stateCode: '36', language: 'te' };
const item = {
  name: 'Marker rice',
  aliases: [],
  hsnSac: '1006',
  unit: 'KGS',
  ratePaise: 6_050,
  rateIncludesTax: true,
  gstRate: 500,
  trackStock: true,
};
const expense = {
  date: '2026-12-11',
  vendor: 'Marker traders',
  amountPaise: 10_500,
  gstPaise: 500,
  category: 'stock_purchase',
  ownCategory: null,
  mode: 'cash',
  note: null,
  captureId: null,
};
const draft = (customerId: string | null) => ({
  customerId,
  dueDate: '2026-12-31',
  notes: null,
  lines: [
    { itemId: null, name: 'Marker rice', hsnSac: null, unit: 'KGS', qty: 1_000, ratePaise: 6_050, rateIncludesTax: true, gstRate: 500, discount: null },
  ],
});

describe('who may call a route', () => {
  it('finds the routes in the contract, and only these need no sign-in', () => {
    expect(routes.length).toBeGreaterThan(40);
    expect(routes.filter((r) => !r.secured).map((r) => `${r.method} ${r.path}`)).toEqual([
      'get /health',
      'get /ready',
      'get /i/{token}',
      'get /i/{token}/pdf',
      'get /assets/{file}',
    ]);
  });

  it('refuses every other route without a sign-in, and with a bad one', async () => {
    for (const { method, path } of routes.filter((r) => r.secured)) {
      const url = path.replace('{id}', '0'.repeat(24));
      expect((await call(null, method, url)).status, `${method} ${path}`).toBe(401);
      const forged = await request(app)[method](`/v1${url}`).set({ Authorization: 'Bearer forged' });
      expect(forged.status, `${method} ${path}`).toBe(401);
    }
  });
});

describe("one shop cannot reach another's records", () => {
  it('answers "not found" to every route that takes an ID, changes nothing, and lists nothing', async () => {
    const id = async (path: string, body: object, want = 201) => {
      const res = await call('a', 'post', path, body);
      expect(res.status, `${path} ${JSON.stringify(res.body)}`).toBe(want);
      return String(res.body.id);
    };
    const ids = {
      customer: await id('/customers', customer),
      item: await id('/items', item),
      expense: await id('/expenses', expense),
      capture: await id('/captures', { kind: 'text', intent: 'sale', text: 'Marker rice 1 kg' }),
      invoice: '',
      entry: '',
    };
    ids.invoice = await id('/invoices', draft(ids.customer));
    await id(`/invoices/${ids.invoice}/issue`, {}, 200);
    const payment = { customerId: null, invoiceId: ids.invoice, kind: 'payment', amountPaise: 1_000, date: '2026-12-18', mode: 'cash', note: null };
    ids.entry = await id('/payments', payment);

    const changed = { name: 'Stolen', archived: true };
    // Each body is one the owner's own request would be accepted with, so only the shop can be the reason for a refusal.
    const requests: Record<string, { id: string; body?: object }> = {
      'get /customers/{id}': { id: ids.customer },
      'put /customers/{id}': { id: ids.customer, body: { ...customer, gstin: null, address: null, remindersOff: false, ...changed } },
      'get /customers/{id}/ledger': { id: ids.customer },
      'post /customers/{id}/ledger': { id: ids.customer, body: { amountPaise: 100, date: '2026-12-18', note: 'x' } },
      'post /customers/{id}/statement': { id: ids.customer, body: { language: null } },
      'get /items/{id}': { id: ids.item },
      'put /items/{id}': { id: ids.item, body: { ...item, lowStockAt: null, ...changed } },
      'post /items/{id}/stock-adjust': { id: ids.item, body: { action: 'add', qty: 1_000 } },
      'get /invoices/{id}': { id: ids.invoice },
      'put /invoices/{id}': { id: ids.invoice, body: draft(null) },
      'post /invoices/{id}/issue': { id: ids.invoice },
      'post /invoices/{id}/cancel': { id: ids.invoice, body: { reason: null } },
      'post /invoices/{id}/share': { id: ids.invoice, body: { language: null } },
      'get /invoices/{id}/payments': { id: ids.invoice },
      'get /invoices/{id}/reminders': { id: ids.invoice },
      'put /invoices/{id}/reminders': { id: ids.invoice, body: { own: { enabled: false, daysFromDue: [1] } } },
      'post /invoices/{id}/reminders': { id: ids.invoice, body: { daysFromDue: 0, status: 'skipped' } },
      'post /ledger/{id}/void': { id: ids.entry, body: { reason: 'x' } },
      'get /expenses/{id}': { id: ids.expense },
      'put /expenses/{id}': { id: ids.expense, body: { ...expense, amountPaise: 90_000 } },
      'delete /expenses/{id}': { id: ids.expense },
      'get /captures/{id}': { id: ids.capture },
      'get /captures/{id}/photo': { id: ids.capture },
    };
    const takeId = routes.filter((r) => r.path.includes('{id}') && !r.path.startsWith('/staff/'));
    expect(takeId.map((r) => `${r.method} ${r.path}`).toSorted()).toEqual(Object.keys(requests).toSorted());

    const reads = takeId.filter((r) => r.method === 'get' && !r.path.endsWith('/photo')).map((r) => r.path);
    const snapshot = async () => {
      const found: unknown[] = [];
      for (const path of reads) {
        const res = await call('a', 'get', path.replace('{id}', requests[`get ${path}`]?.id ?? ''));
        expect(res.status, path).toBe(200);
        found.push(res.body);
      }
      return found;
    };
    const before = await snapshot();
    for (const { method, path } of takeId) {
      const asked = requests[`${method} ${path}`];
      const res = await call('b', method, path.replace('{id}', asked?.id ?? ''), asked?.body);
      expect([res.status, res.body.error?.code], `${method} ${path}`).toEqual([404, 'not_found']);
    }
    expect(await snapshot()).toEqual(before);

    // IDs inside a body: another shop's customer, item, bill and capture.
    const line = { ...draft(null).lines[0], itemId: ids.item };
    expect((await call('b', 'post', '/invoices', draft(ids.customer))).status).toBe(400);
    expect((await call('b', 'post', '/invoices', { ...draft(null), lines: [line] })).status).toBe(400);
    expect((await call('b', 'post', '/payments', payment)).status).toBe(404);
    expect((await call('b', 'post', '/payments', { ...payment, invoiceId: null, customerId: ids.customer })).status).toBe(404);
    expect((await call('b', 'post', '/expenses', { ...expense, captureId: ids.capture })).status).toBe(400);

    // Every page without an ID: nothing of shop a in it.
    const query = '?month=2026-12&language=en&format=csv';
    for (const { path } of routes.filter((r) => r.secured && r.method === 'get' && !r.path.includes('{id}') && !r.path.startsWith('/staff/'))) {
      const res = await call('b', 'get', path + query);
      expect(res.status, path).toBe(200);
      const text = Buffer.isBuffer(res.body) ? res.body.toString('utf8') : JSON.stringify(res.body);
      expect(text, path).not.toMatch(/Marker|9000000001/);
    }
  });

  it('opens the staff pages to nobody else', async () => {
    for (const { method, path } of routes.filter((r) => r.path.startsWith('/staff/'))) {
      expect((await call('a', method, path.replace('{id}', '0'.repeat(24)))).status, path).toBe(403);
    }
  });
});

describe('limits', () => {
  it('limits every signed-in account on every route, and captures and uploads per shop', async () => {
    await call('a', 'get', '/customers');
    expect(limited.some((k) => k.startsWith('user:'))).toBe(true);
    await call('a', 'post', '/captures', { kind: 'text', intent: 'sale', text: 'Rice 1 kg' });
    expect(limited.some((k) => k.startsWith('capture:'))).toBe(true);
    await call('a', 'post', '/uploads', { kind: 'image', contentType: 'image/png', size: 10 });
    expect(limited.some((k) => k.startsWith('upload:'))).toBe(true);

    rateLimit = async (k) => (k.startsWith('user:') ? 30 : 0);
    for (const { method, path } of routes.filter((r) => r.secured)) {
      const res = await call('a', method, path.replace('{id}', '0'.repeat(24)));
      expect([res.status, res.headers['retry-after']], `${method} ${path}`).toEqual([429, '30']);
    }
  });

  /** The three commands the limiter uses; `broken` is a Redis that is down. */
  const fakeRedis = (broken = false) => {
    const rows = new Map<string, { count: number; ttl: number }>();
    const row = (k: string) => {
      if (broken) throw new Error('connection is closed');
      const found = rows.get(k) ?? { count: 0, ttl: -1 };
      rows.set(k, found);
      return found;
    };
    const redis = {
      incr: async (k: string) => ++row(k).count,
      expire: async (k: string, seconds: number) => ((row(k).ttl = seconds), 1),
      ttl: async (k: string) => row(k).ttl,
    };
    return { rows, redis: redis as unknown as Redis };
  };

  it('counts up to the limit, and never blocks for good when a window was left without an end', async () => {
    const { rows, redis } = fakeRedis();
    const limiter = createRedisRateLimiter(redis, () => {});
    expect([await limiter('k', 2, 60), await limiter('k', 2, 60), await limiter('k', 2, 60)]).toEqual([0, 0, 60]);
    // As if the server stopped between the two commands.
    rows.set('rl:k', { count: 9, ttl: -1 });
    expect(await limiter('k', 2, 60)).toBe(60);
    expect(rows.get('rl:k')?.ttl).toBe(60);
  });

  it('lets requests through while Redis is down, so billing goes on', async () => {
    const problems: unknown[] = [];
    const limiter = createRedisRateLimiter(fakeRedis(true).redis, (err) => void problems.push(err));
    expect(await limiter('k', 1, 60)).toBe(0);
    expect(problems).toHaveLength(1);
    const silent = { incr: () => new Promise(() => {}) } as unknown as Redis;
    expect(await createRedisRateLimiter(silent, (err) => void problems.push(err), 20)('k', 1, 60)).toBe(0);
    expect(problems).toHaveLength(2);
  });
});

describe('what leaves the server', () => {
  it('writes no search text to the logs: it can be a customer\'s name or phone number', async () => {
    await call('a', 'get', '/customers?q=9876501234');
    const log = lines.join('');
    expect(log).toContain('/v1/customers');
    expect(log).not.toContain('9876501234');
  });

  it('answers a malformed request with its own error, not as a fault of the server', async () => {
    const send = (headers: Record<string, string>) => request(app).post('/v1/items').set({ ...as('a'), ...headers }).send('{"a":1}');
    const bad = [
      await request(app).get('/v1/items/%E0%A4%A').set(as('a')),
      await send({ 'content-type': 'application/json; charset=nonsense' }),
      await send({ 'content-type': 'application/json', 'content-encoding': 'nonsense' }),
    ];
    for (const res of bad) {
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
      expect(res.body.error.code).toBe('validation_failed');
    }
  });

  it('sends every answer with the safe headers, and keeps shop data out of caches', async () => {
    for (const res of [await call('a', 'get', '/customers'), await call(null, 'get', '/customers'), await request(app).get('/nothing')]) {
      expect(res.headers).toMatchObject({ 'x-content-type-options': 'nosniff', 'strict-transport-security': 'max-age=31536000' });
      expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    }
    expect((await call('a', 'get', '/customers')).headers['cache-control']).toBe('private, no-store');
  });

  it('signs the type and size of an upload into its link, so storage refuses any other file', async () => {
    const files = createS3FileStore({ endpoint: 'https://s3.test', region: 'eu-1', accessKeyId: 'id', secretAccessKey: 'secret', bucket: 'files' });
    const link = new URL(await files.signPut('captures/x/image/y.png', 'image/png', 1234, 900));
    expect(link.searchParams.get('X-Amz-SignedHeaders')?.split(';')).toEqual(['content-length', 'content-type', 'host']);
  });
});
