// The staff-only Agent runs routes (D10, D23): who may open them, filters, and what is hidden.
import { pino } from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';
import type { StaffRunDetail } from '../../src/data/staff.js';
import { createApp } from '../../src/http/app.js';
import { fakeAccounts, memoryStores, pdfDeps, validSetup } from '../fakes.js';

const as = (uid: string) => ({ Authorization: `Bearer valid:${uid}` });
const id = (n: number) => n.toString(16).padStart(24, '0');

let stores: ReturnType<typeof memoryStores>;
let app: ReturnType<typeof createApp>;

type Run = StaffRunDetail['runs'][number];
const run = (n: number, over: Partial<Run> = {}): Run => ({
  id: id(n),
  businessId: id(900),
  businessName: 'Lakshmi Kirana',
  agent: 'extractor',
  version: '3',
  step: 'extract',
  captureId: id(500),
  model: null,
  promptVersion: null,
  tokens: null,
  costPaise: 0,
  durationMs: 4,
  error: null,
  createdAt: new Date('2026-12-12T06:00:00Z'),
  output: { sure: true },
  ...over,
});

beforeEach(() => {
  stores = memoryStores();
  stores.staff.details.push({
    capture: {
      id: id(500),
      kind: 'text',
      intent: 'sale',
      status: 'ready',
      error: null,
      input: 'Ravi 9876543210 ko 2 kg chawal 60',
      createdAt: new Date('2026-12-12T06:00:00Z'),
    },
    runs: [
      run(1, { output: { sure: false, extraction: { notes: 'call ९८७६५४३२१०' } } }),
      run(2, { step: 'readWithAi', model: 'groq:m', error: 'status 429', output: null }),
      run(3, { step: 'readWithAi', model: 'gemini:m', durationMs: 12_000, tokens: 700, businessName: 'Ravi Stores' }),
    ],
  });
  const accounts = fakeAccounts({ staffEmails: new Set(['staff@example.com', 'unverified-staff@example.com']) });
  app = createApp({ logger: pino({ level: 'silent' }), version: 'test', checks: [], accounts, ...stores, ...pdfDeps() });
});

const list = (query = '') => request(app).get(`/v1/staff/agent-runs${query}`).set(as('staff'));
const ids = (body: { data: { id: string }[] }) => body.data.map((r) => r.id);

describe('who may open the Agent runs page', () => {
  it('is refused without sign-in, to a shop owner, and to a staff email that is not verified', async () => {
    for (const path of ['/v1/staff/agent-runs', `/v1/staff/agent-runs/${id(1)}`]) {
      expect((await request(app).get(path)).status).toBe(401);
      for (const uid of ['owner', 'unverified-staff']) {
        const res = await request(app).get(path).set(as(uid));
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('forbidden');
        expect(JSON.stringify(res.body)).not.toContain('Lakshmi');
      }
    }
  });

  it('is told to the app in the session, also right after setup', async () => {
    const staff = async (uid: string) => (await request(app).post('/v1/auth/session').set(as(uid))).body.staff;
    expect(await staff('staff')).toBe(true);
    expect(await staff('owner')).toBe(false);
    expect(await staff('unverified-staff')).toBe(false);
    const setup = await request(app).post('/v1/business').set(as('staff')).send(validSetup());
    expect(setup.body.staff).toBe(true);
    expect((await request(app).get('/v1/me').set(as('staff'))).body.staff).toBe(true);
  });

  it('reads the staff emails in any case, and refuses something that is not an email', () => {
    const base = { MONGODB_URI: 'm', REDIS_URL: 'r', FIREBASE_PROJECT_ID: 'p' };
    expect(loadEnv(base).STAFF_EMAILS).toEqual([]);
    expect(loadEnv({ ...base, STAFF_EMAILS: ' Asha@Example.com , b@example.com' }).STAFF_EMAILS).toEqual(['asha@example.com', 'b@example.com']);
    expect(() => loadEnv({ ...base, STAFF_EMAILS: 'everyone' })).toThrow(/STAFF_EMAILS/);
  });
});

describe('the list', () => {
  it('shows every try without its output, and pages', async () => {
    const first = await list('?limit=2');
    expect(first.status).toBe(200);
    expect(ids(first.body)).toEqual([id(3), id(2)]);
    expect(first.body.nextOffset).toBe(2);
    expect(first.body.data[0]).toMatchObject({ businessName: 'Ravi Stores', model: 'gemini:m', tokens: 700, createdAt: '2026-12-12T06:00:00.000Z' });
    expect(first.body.data[0]).not.toHaveProperty('output');
    const next = await list('?limit=2&offset=2');
    expect(ids(next.body)).toEqual([id(1)]);
    expect(next.body.nextOffset).toBeNull();
  });

  it('filters by failed, slow and business name', async () => {
    expect(ids((await list('?show=failed')).body)).toEqual([id(2)]);
    expect(ids((await list('?show=slow')).body)).toEqual([id(3)]);
    expect(ids((await list('?q=lakshmi')).body)).toEqual([id(2), id(1)]);
    expect((await list('?show=broken')).status).toBe(400);
  });
});

describe('one run', () => {
  it('opens every try of its capture in order, with phone numbers hidden in any script', async () => {
    const res = await request(app).get(`/v1/staff/agent-runs/${id(2)}`).set(as('staff'));
    expect(res.status).toBe(200);
    expect(ids({ data: res.body.runs })).toEqual([id(1), id(2), id(3)]);
    expect(res.body.capture).toMatchObject({ status: 'ready', input: 'Ravi [P1] ko 2 kg chawal 60' });
    expect(JSON.parse(res.body.runs[0].output)).toEqual({ sure: false, extraction: { notes: 'call [P1]' } });
    expect(res.body.runs[1]).toMatchObject({ error: 'status 429', output: null });
  });

  it('is not found for an unknown or malformed ID', async () => {
    expect((await request(app).get(`/v1/staff/agent-runs/${id(77)}`).set(as('staff'))).status).toBe(404);
    expect((await request(app).get('/v1/staff/agent-runs/nope').set(as('staff'))).status).toBe(404);
  });
});
