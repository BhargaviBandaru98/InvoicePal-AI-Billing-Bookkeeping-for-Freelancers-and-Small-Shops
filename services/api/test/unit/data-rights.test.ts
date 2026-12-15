import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, inflateRawSync } from 'node:zlib';
import type { Express } from 'express';
import { pino } from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ErasureStore } from '../../src/data/erasure.js';
import { createLocalFileStore } from '../../src/files/store.js';
import { zip, type ZipFile } from '../../src/files/zip.js';
import { createApp } from '../../src/http/app.js';
import { erase } from '../../src/worker/processors/erasure.js';
import { businessRecord, fakeAccounts, memoryFiles, memoryStores, pdfDeps, validSetup } from '../fakes.js';

// The bill-keeping choice, the shop's copy of its data, and deleting the account (D36).

const as = (uid: string) => ({ Authorization: `Bearer valid:${uid}` });
let keys = 0;
const key = () => ({ 'Idempotency-Key': `data-rights-${String(++keys).padStart(8, '0')}` });
let today: Date;
let app: Express;
let files: ReturnType<typeof memoryFiles>;
let limited: { key: string; limit: number }[];
let wait: number;

beforeEach(async () => {
  today = new Date('2026-12-14T05:00:00Z');
  files = memoryFiles();
  limited = [];
  wait = 0;
  app = createApp({
    logger: pino({ level: 'silent' }),
    version: 'test',
    checks: [],
    accounts: fakeAccounts({
      rateLimit: async (k, limit) => {
        limited.push({ key: k, limit });
        return k.startsWith('export:') ? wait : 0;
      },
    }),
    ...memoryStores(() => today),
    ...pdfDeps(),
    files,
    now: () => today,
  });
  for (const uid of ['a', 'b']) await request(app).post('/v1/business').set(as(uid)).send(validSetup());
});

/** Reads a ZIP by its directory, checking every size and checksum. */
function unzip(data: Buffer): Map<string, Buffer> {
  const end = data.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  const result = new Map<string, Buffer>();
  let at = data.readUInt32LE(end + 16);
  for (let n = data.readUInt16LE(end + 10); n > 0; n--) {
    expect(data.toString('latin1', at, at + 4)).toBe('PK\x01\x02');
    const nameLength = data.readUInt16LE(at + 28);
    const name = data.toString('utf8', at + 46, at + 46 + nameLength);
    const local = data.readUInt32LE(at + 42);
    const start = local + 30 + data.readUInt16LE(local + 26);
    const packed = data.subarray(start, start + data.readUInt32LE(at + 20));
    const body = data.readUInt16LE(at + 10) === 8 ? inflateRawSync(packed) : Buffer.from(packed);
    expect(body.length).toBe(data.readUInt32LE(at + 24));
    expect(crc32(body)).toBe(data.readUInt32LE(at + 16));
    result.set(name, body);
    at += 46 + nameLength;
  }
  expect(at).toBe(end);
  return result;
}

const download = (uid: string) => request(app).get('/v1/business/export').set(as(uid)).buffer(true).responseType('blob');

describe('how long bills are kept', () => {
  it('is eight years unless the owner chooses, and can be changed later', async () => {
    const { keepBills: _left, ...setup } = validSetup();
    const made = await request(app).post('/v1/business').set(as('c')).send(setup);
    expect(made.body.business.keepBills).toBe('eight_years');
    const own = await request(app).post('/v1/business').set(as('d')).send({ ...setup, keepBills: 'always' });
    expect(own.body.business.keepBills).toBe('always');
    const put = (keepBills?: string) => request(app).put('/v1/business').set(as('c')).send({ ...businessRecord(), keepBills });
    expect((await put('ten_years')).body.keepBills).toBe('ten_years');
    // The owner's own years: never below 8, and only with always, so an older app deletes nothing.
    const years = (keepBillsYears: unknown, keepBills = 'always') =>
      request(app).put('/v1/business').set(as('c')).send({ ...businessRecord(), keepBills, keepBillsYears });
    expect((await years(12)).body).toMatchObject({ keepBills: 'always', keepBillsYears: 12 });
    expect((await put('always')).body.keepBillsYears).toBeNull();
    for (const bad of [2, 7, 51, 8.5]) expect((await years(bad)).status).toBe(400);
    expect((await years(12, 'ten_years')).status).toBe(400);
    // Less than the law asks for is not a choice, and a saved choice is never reset by leaving it out.
    expect((await put('two_years')).status).toBe(400);
    expect((await put()).status).toBe(400);
  });
});

describe("the shop's copy of its data", () => {
  it('has every record, bill and purchase photo of this shop, and none of another', async () => {
    const post = async (uid: string, path: string, body: object = {}) => {
      const res = await request(app).post(`/v1${path}`).set(as(uid)).set(key()).send(body);
      expect(res.status, `${path} ${JSON.stringify(res.body)}`).toBeLessThan(300);
      return res.body;
    };
    for (const [uid, name] of [
      ['a', '=Ravi'],
      ['b', 'Other shop'],
    ] as const) {
      const customer = await post(uid, '/customers', { name, whatsapp: '9123456789', stateCode: '36', language: 'te' });
      await post(uid, '/items', {
        name: `${name} rice`,
        aliases: ['chawal'],
        hsnSac: '1006',
        unit: 'KGS',
        ratePaise: 6_050,
        rateIncludesTax: true,
        gstRate: 500,
        trackStock: true,
        stockQty: 12_500,
        lowStockAt: null,
      });
      const line = { itemId: null, name: 'బియ్యం', hsnSac: '1006', unit: 'KGS', qty: 2_500, ratePaise: 10_000, rateIncludesTax: false, gstRate: 500, discount: null };
      const draft = await post(uid, '/invoices', { customerId: customer.id, dueDate: '2026-12-31', notes: null, lines: [line] });
      await post(uid, `/invoices/${draft.id}/issue`);
      await post(uid, '/invoices', { customerId: null, dueDate: '2026-12-31', notes: 'a draft', lines: [line] });
      await post(uid, '/payments', { customerId: null, invoiceId: draft.id, kind: 'payment', amountPaise: 5_000, date: '2026-12-14', mode: 'upi', note: null });
    }
    const upload = await post('a', '/uploads', { kind: 'image', contentType: 'image/jpeg', size: 3 });
    await files.put(upload.fileKey, new Uint8Array([1, 2, 3]), 'image/jpeg');
    const capture = await post('a', '/captures', { kind: 'image', intent: 'expense', fileKey: upload.fileKey });
    const expense = await post('a', '/expenses', {
      date: '2026-12-01',
      vendor: 'Traders, "Old" Town',
      amountPaise: 10_500,
      gstPaise: 500,
      category: 'stock_purchase',
      ownCategory: null,
      mode: 'cash',
      note: null,
      captureId: capture.id,
    });

    const res = await download('a');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('no-store');
    const copy = unzip(res.body as Buffer);
    const photo = `purchase-bills/2026-12-01-${expense.id}.jpg`;
    expect([...copy.keys()]).toEqual([
      'shop.csv',
      'customers.csv',
      'items.csv',
      'bills/INV-2026-27-0001.html',
      'bills.csv',
      'bill-items.csv',
      'payments-and-udhaar.csv',
      photo,
      'expenses.csv',
    ]);
    const rows = (name: string) => (copy.get(name) ?? Buffer.alloc(0)).toString('utf8').replace('\uFEFF', '').trimEnd().split('\r\n');
    expect(rows('shop.csv')).toContain('Shop,Lakshmi Kirana');
    // A name that a spreadsheet would run as a formula is made harmless.
    expect(rows('customers.csv')[1]).toBe("'=Ravi,9123456789,,36,,te,213.00,no");
    expect(rows('items.csv')[1]).toBe("'=Ravi rice,chawal,1006,KGS,60.50,yes,5,12.5,,no");
    expect(rows('bills.csv')).toHaveLength(3);
    expect(rows('bills.csv').find((r) => r.startsWith('INV'))).toBe(
      'INV/2026-27/0001,2026-12-14,2026-12-31,partially_paid,tax_invoice,=Ravi,,36,250.00,6.25,6.25,0.00,0.50,263.00,50.00,,'.replace('=Ravi', "'=Ravi"),
    );
    expect(rows('bill-items.csv')[2] + rows('bill-items.csv')[1]!).toContain('INV/2026-27/0001,బియ్యం,1006,2.5,KGS,100.00,0.00,250.00,5,6.25,6.25,0.00,262.50');
    expect(rows('payments-and-udhaar.csv')[1]).toBe("2026-12-14,payment,'=Ravi,INV/2026-27/0001,50.00,upi,,no,");
    expect(rows('expenses.csv')[1]).toBe(`2026-12-01,"Traders, ""Old"" Town",105.00,5.00,stock_purchase,cash,,${photo}`);
    expect([...(copy.get(photo) ?? [])]).toEqual([1, 2, 3]);
    const html = (copy.get('bills/INV-2026-27-0001.html') ?? Buffer.alloc(0)).toString('utf8');
    expect(html).toContain('INV/2026-27/0001');
    // It opens without a connection: nothing is loaded and nothing is linked.
    expect(html).not.toMatch(/src=|href=|url\(/);
    expect(Buffer.concat([...copy.values()]).includes('Other shop')).toBe(false);
  });

  it('is limited to five an hour for one shop', async () => {
    expect((await download('a')).status).toBe(200);
    expect(limited.find((l) => l.key.startsWith('export:'))?.limit).toBe(5);
    wait = 60;
    const res = await request(app).get('/v1/business/export').set(as('a'));
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('rate_limited');
  });

  it('fails as a whole when a file cannot be read, never as a short file that looks complete', async () => {
    files.get = async () => {
      throw new Error('storage is down');
    };
    const upload = await request(app).post('/v1/uploads').set(as('a')).send({ kind: 'image', contentType: 'image/jpeg', size: 3 });
    await files.put(upload.body.fileKey, new Uint8Array([1, 2, 3]), 'image/jpeg');
    const capture = await request(app).post('/v1/captures').set(as('a')).set(key()).send({ kind: 'image', intent: 'expense', fileKey: upload.body.fileKey });
    await request(app)
      .post('/v1/expenses')
      .set(as('a'))
      .set(key())
      .send({ date: '2026-12-01', vendor: null, amountPaise: 1, gstPaise: 0, category: 'rent', ownCategory: null, mode: 'cash', note: null, captureId: capture.body.id });
    await expect(download('a')).rejects.toThrow();
  });

  it('makes a ZIP with more files than the old format can count', async () => {
    async function* many(): AsyncGenerator<ZipFile> {
      for (let i = 0; i < 65_600; i++) yield { name: `${i}.txt`, data: Buffer.from('x') };
    }
    const parts: Buffer[] = [];
    for await (const part of zip(many(), today)) parts.push(part);
    const data = Buffer.concat(parts);
    const end64 = data.lastIndexOf(Buffer.from('PK\x06\x06', 'latin1'));
    expect(data.readBigUInt64LE(end64 + 32)).toBe(65_600n);
    const start = Number(data.readBigUInt64LE(end64 + 48));
    expect(data.toString('latin1', start, start + 4)).toBe('PK\x01\x02');
    expect(start + Number(data.readBigUInt64LE(end64 + 40))).toBe(end64);
  });
});

describe('deleting the account', () => {
  const ask = (uid: string, body: object = { confirm: true }) => request(app).post('/v1/account/deletion').set(as(uid)).send(body);

  it('sets a day 30 days away, keeps the first one, and can be undone', async () => {
    expect((await ask('a', {})).status).toBe(400);
    expect((await ask('a', { confirm: false })).status).toBe(400);
    const asked = await ask('a');
    expect(asked.status).toBe(200);
    expect(asked.body.user.deletionDate).toBe('2027-01-13');
    expect(asked.body.business.name).toBe('Lakshmi Kirana');
    today = new Date('2026-12-20T05:00:00Z');
    expect((await ask('a')).body.user.deletionDate).toBe('2027-01-13');
    // The app goes on working, and the other account is not touched.
    expect((await request(app).get('/v1/customers').set(as('a'))).status).toBe(200);
    expect((await request(app).get('/v1/me').set(as('b'))).body.user.deletionDate).toBeNull();
    const kept = await request(app).delete('/v1/account/deletion').set(as('a'));
    expect(kept.body.user.deletionDate).toBeNull();
    expect((await request(app).get('/v1/me').set(as('a'))).body.user.deletionDate).toBeNull();
  });
});

describe('the nightly job', () => {
  const job = () => {
    const done: string[] = [];
    const step =
      (name: string) =>
      async (...args: string[]) =>
        void done.push([name, ...args].join(' '));
    const store: ErasureStore = {
      accountsDue: async (day) => {
        done.push(`due ${day}`);
        return [{ userId: 'u1', uid: 'uid1', businessId: 'b1' }, { userId: 'u2', uid: 'uid2', businessId: null }];
      },
      eraseRecords: step('records'),
      eraseBusiness: step('business'),
      eraseUser: step('user'),
      oldBills: async () => [{ businessId: 'b3', invoiceId: 'i1', captureFileKey: 'captures/b3/audio/x.webm' }],
      eraseBill: step('bill'),
    };
    return { done, store, failures: [] as unknown[] };
  };

  it('deletes records, files, the sign-in and the user, in an order that can be repeated', async () => {
    const { done, store } = job();
    const result = await erase({
      store,
      files: { removeAll: async (p) => void done.push(`files ${p}`) },
      removeSignIn: async (uid) => void done.push(`sign-in ${uid}`),
      onFailed: () => {},
      // 8:30 pm on the 12th in London is the 13th in India.
      now: () => new Date('2027-01-12T20:30:00Z'),
    });
    expect(result).toEqual({ accounts: 2, bills: 1 });
    expect(done).toEqual([
      'due 2027-01-13',
      'records b1',
      'files invoices/b1/',
      'files captures/b1/',
      'files reports/b1/',
      'business b1',
      'records b1',
      'sign-in uid1',
      'user u1',
      'sign-in uid2',
      'user u2',
      'files invoices/b3/i1/',
      'files captures/b3/audio/x.webm',
      'bill b3 i1',
    ]);
  });

  it('goes on after a failure, keeps what it needs to try again, and reports it', async () => {
    const { done, store, failures } = job();
    const run = erase({
      store,
      files: {
        removeAll: async (p) => {
          if (p.includes('b1')) throw new Error('storage is down');
        },
      },
      removeSignIn: null,
      onFailed: (_err, what) => void failures.push(what),
    });
    await expect(run).rejects.toThrow('1 could not be deleted');
    expect(failures).toEqual([{ userId: 'u1' }]);
    expect(done).not.toContain('business b1');
    expect(done).not.toContain('user u1');
    expect(done).toContain('user u2');
    expect(done).toContain('bill b3 i1');
  });
});

describe('deleting files', () => {
  it('removes one folder or one file, and refuses anything wider than one business', async () => {
    const root = await mkdtemp(join(tmpdir(), 'invoicepal-'));
    try {
      const store = createLocalFileStore(root);
      const body = new Uint8Array([1]);
      for (const name of ['captures/b1/audio/x.webm', 'captures/b1/image/y.jpg', 'captures/b11/audio/z.webm']) await store.put(name, body, '');
      await store.removeAll('captures/b1/audio/x.webm');
      expect(await store.get('captures/b1/audio/x.webm')).toBeNull();
      expect(await store.get('captures/b1/image/y.jpg')).not.toBeNull();
      await store.removeAll('captures/b1/');
      await store.removeAll('captures/b1/');
      expect(await store.get('captures/b1/image/y.jpg')).toBeNull();
      expect(await store.get('captures/b11/audio/z.webm')).not.toBeNull();
      for (const wide of ['', '/', 'captures/', 'captures//', 'captures/b1', '../']) await expect(store.removeAll(wide), wide).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
