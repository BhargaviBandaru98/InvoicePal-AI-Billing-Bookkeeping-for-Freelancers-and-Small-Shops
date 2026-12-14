import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pino } from 'pino';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createLocalFileStore, type FileStore } from '../../src/files/store.js';
import { createApp } from '../../src/http/app.js';
import { fakeAccounts, memoryStores, pdfDeps } from '../fakes.js';

// Development only (D20): without S3 the API takes the upload itself, behind the same kind of signed link.

const NOW = Date.parse('2026-12-12T05:00:00Z');
let root: string;
let now: number;
let files: FileStore;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'invoicepal-uploads-'));
  now = NOW;
  files = createLocalFileStore(root, { baseUrl: 'http://localhost:8080', clock: () => now });
});
afterEach(() => rm(root, { recursive: true, force: true }));

const app = () =>
  createApp({ logger: pino({ level: 'silent' }), version: 'test', checks: [], accounts: fakeAccounts(), ...memoryStores(), ...pdfDeps(), files });
const pathOf = (url: string) => url.replace('http://localhost:8080', '');
const KEY = 'captures/b1/audio/00000000-0000-4000-8000-000000000000.webm';

describe('local signed uploads (D20)', () => {
  it('stores a file sent to its link with the type it was signed for', async () => {
    const url = await files.signPut(KEY, 'audio/webm', 3, 900);
    expect(url).toMatch(/^http:\/\/localhost:8080\/dev-uploads\?key=/);
    const res = await request(app()).put(pathOf(url)).set('Content-Type', 'audio/webm').send(Buffer.from([1, 2, 3]));
    expect(res.status).toBe(200);
    expect(await files.get(KEY)).toEqual(new Uint8Array([1, 2, 3]));
    expect(await files.head(KEY)).toEqual({ size: 3, contentType: null });
  });

  it('refuses another type or size, a changed key, a changed signature and an expired link', async () => {
    const url = await files.signPut(KEY, 'audio/webm', 1, 900);
    const put = (path: string, type = 'audio/webm') => request(app()).put(path).set('Content-Type', type).send(Buffer.from([1]));
    expect((await put(pathOf(url), 'text/html')).status).toBe(401);
    const larger = await request(app()).put(pathOf(url)).set('Content-Type', 'audio/webm').send(Buffer.from([1, 2]));
    expect(larger.status).toBe(401);
    expect((await put(pathOf(url).replace('size=1', 'size=2'))).status).toBe(401);
    expect((await put(pathOf(url).replace('b1', 'b2'))).status).toBe(401);
    expect((await put(pathOf(url).replace(/sig=.{4}/, 'sig=AAAA'))).status).toBe(401);
    now = NOW + 901_000;
    expect((await put(pathOf(url))).status).toBe(401);
    expect(await files.head(KEY)).toBeNull();
  });

  it('never signs a key outside its folder', async () => {
    await expect(files.signPut('../outside.webm', 'audio/webm', 1, 900)).rejects.toThrow('outside');
  });

  it('has no upload route when files are in S3', async () => {
    const res = await request(createApp({ logger: pino({ level: 'silent' }), version: 'test', checks: [], accounts: fakeAccounts(), ...memoryStores(), ...pdfDeps() }))
      .put('/dev-uploads')
      .send('x');
    expect(res.status).toBe(404);
  });
});
