import { readFileSync } from 'node:fs';
import { pino } from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { createApp } from '../../src/http/app.js';
import { businessRecord, fakeAccounts, testGstin, validSetup, memoryStores, pdfDeps } from '../fakes.js';

const logger = pino({ level: 'silent' });
const newApp = (overrides: Parameters<typeof fakeAccounts>[0] = {}) =>
  createApp({ logger, version: 'test', checks: [], accounts: fakeAccounts(overrides), ...memoryStores(), ...pdfDeps(), corsOrigins: ['http://localhost:8090'] });
const as = (uid: string) => ({ Authorization: `Bearer valid:${uid}` });

describe('sign-in', () => {
  it('rejects requests without a token', async () => {
    const res = await request(newApp()).get('/v1/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('unauthorized');
  });

  it('rejects an invalid token', async () => {
    const res = await request(newApp()).post('/v1/auth/session').set('Authorization', 'Bearer forged');
    expect(res.status).toBe(401);
  });

  it('creates the user on first sign-in, with no business yet', async () => {
    const res = await request(newApp()).post('/v1/auth/session').set(as('a'));
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ name: 'Owner a', email: 'a@example.com', phone: null, appLanguage: 'en' });
    expect(res.body.business).toBeNull();
  });

  it('limits sign-in attempts', async () => {
    const res = await request(newApp({ rateLimit: async () => 42 })).post('/v1/auth/session').set(as('a'));
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('42');
    expect(res.body.error.code).toBe('rate_limited');
  });
});

describe('business setup', () => {
  it('needs setup before the business can be read', async () => {
    const res = await request(newApp()).get('/v1/business').set(as('a'));
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('setup_required');
  });

  it('creates the business and saves phone, language and consent', async () => {
    const app = newApp();
    const res = await request(app).post('/v1/business').set(as('a')).send(validSetup());
    expect(res.status).toBe(201);
    expect(res.body.business).toMatchObject({ name: 'Lakshmi Kirana', stateCode: '36', invoicePrefix: 'INV' });
    expect(res.body.user).toMatchObject({ phone: '9876543210', appLanguage: 'te' });
    expect(res.body.user.termsAcceptedAt).not.toBeNull();

    const me = await request(app).get('/v1/me').set(as('a'));
    expect(me.body.business.name).toBe('Lakshmi Kirana');
  });

  it('allows only one business per owner', async () => {
    const app = newApp();
    await request(app).post('/v1/business').set(as('a')).send(validSetup());
    const again = await request(app).post('/v1/business').set(as('a')).send(validSetup());
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('business_exists');
  });

  it('names every invalid field', async () => {
    const body = {
      ...validSetup(),
      address: { line1: '', city: 'Hyderabad', pincode: '012345' },
      invoicePrefix: 'INVOICE',
      ownerPhone: '12345',
      acceptTerms: false,
    };
    const res = await request(newApp()).post('/v1/business').set(as('a')).send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('validation_failed');
    const paths = res.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(
      expect.arrayContaining(['address.line1', 'address.pincode', 'invoicePrefix', 'ownerPhone', 'acceptTerms']),
    );
  });

  it('checks GSTIN against GST type and state', async () => {
    const app = newApp();
    const send = (patch: object) => request(app).post('/v1/business').set(as('a')).send({ ...validSetup(), ...patch });
    expect((await send({ gstin: null })).body.error.details[0].path).toBe('gstin');
    expect((await send({ gstin: testGstin('37') })).body.error.details[0].message).toMatch(/state/);
    expect((await send({ gstType: 'unregistered' })).body.error.details[0].message).toMatch(/no GSTIN/);
    expect((await send({ gstType: 'unregistered', gstin: null })).status).toBe(201);
  });

  it('rejects unknown fields', async () => {
    const res = await request(newApp()).post('/v1/business').set(as('a')).send({ ...validSetup(), plan: 'gold' });
    expect(res.status).toBe(400);
  });
});

const change = (app: ReturnType<typeof newApp>, uid: string, fields: object) =>
  request(app).put('/v1/business').set(as(uid)).send(businessRecord(fields));

describe('changing the business', () => {
  it('saves the whole record, and a null clears what is printed on bills (D28)', async () => {
    const app = newApp();
    await request(app).post('/v1/business').set(as('a')).send(validSetup());
    const res = await change(app, 'a', { name: 'Lakshmi Stores', billPhone: null, billLine: '  ' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: 'Lakshmi Stores', invoicePrefix: 'INV', stateCode: '36', billPhone: null, billLine: null });
  });

  it('saves how bills look, and an app that does not send it changes nothing (D38)', async () => {
    const app = newApp();
    await request(app).post('/v1/business').set(as('a')).send(validSetup());
    const billStyle = { layout: 'letterhead', color: 'maroon', font: 'serif', heading: ' Wholesale & retail ' };
    const saved = { ...billStyle, heading: 'Wholesale & retail' };
    expect((await change(app, 'a', { billStyle })).body.billStyle).toEqual(saved);
    expect((await change(app, 'a', { billStyle: undefined })).body.billStyle).toEqual(saved);
    expect((await change(app, 'a', { billStyle: { ...billStyle, heading: ' ' } })).body.billStyle.heading).toBeNull();
    for (const wrong of [{ color: 'red;}' }, { layout: 'x' }, { heading: 'x'.repeat(81) }, { css: 'x' }]) {
      expect((await change(app, 'a', { billStyle: { ...billStyle, ...wrong } })).status).toBe(400);
    }
  });

  it('refuses a record with a field missing, or a wrong phone number', async () => {
    const app = newApp();
    await request(app).post('/v1/business').set(as('a')).send(validSetup());
    const part = await request(app).put('/v1/business').set(as('a')).send({ name: 'Lakshmi Stores' });
    expect(part.status).toBe(400);
    const phone = await change(app, 'a', { billPhone: '12345' });
    expect(phone.body.error.details[0].path).toBe('billPhone');
  });

  it('keeps GST type, GSTIN and state consistent after a change', async () => {
    const app = newApp();
    await request(app).post('/v1/business').set(as('a')).send(validSetup());
    const moved = await change(app, 'a', { stateCode: '37' });
    expect(moved.status).toBe(400);
    const unregistered = await change(app, 'a', { gstType: 'unregistered', gstin: null });
    expect(unregistered.status).toBe(200);
    expect(unregistered.body.gstin).toBeNull();
  });
});

describe('data isolation', () => {
  it("one owner never sees another owner's business", async () => {
    const app = newApp();
    await request(app).post('/v1/business').set(as('a')).send(validSetup());
    const other = await request(app).get('/v1/business').set(as('b'));
    expect(other.status).toBe(404);
    const changed = await change(app, 'b', { name: 'Hijack' });
    expect(changed.status).toBe(404);
    const mine = await request(app).get('/v1/business').set(as('a'));
    expect(mine.body.name).toBe('Lakshmi Kirana');
  });
});

describe('CORS', () => {
  it('answers the preflight for the web app origin', async () => {
    const res = await request(newApp()).options('/v1/me').set('Origin', 'http://localhost:8090');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:8090');
    expect(res.headers['access-control-allow-headers']).toContain('authorization');
  });

  it('allows every method the contract uses', async () => {
    const contract = parse(readFileSync(new URL('../../../../packages/contract/openapi.yaml', import.meta.url), 'utf8')) as {
      paths: Record<string, Record<string, unknown>>;
    };
    const used = new Set(
      Object.values(contract.paths).flatMap((item) =>
        Object.keys(item).filter((k) => ['get', 'post', 'put', 'patch', 'delete'].includes(k)),
      ),
    );
    const res = await request(newApp()).options('/v1/customers').set('Origin', 'http://localhost:8090');
    const allowed = String(res.headers['access-control-allow-methods']).split(',').map((m) => m.trim().toLowerCase());
    for (const method of used) expect(allowed, method).toContain(method);
    // Every request header the contract defines must pass the preflight too.
    expect(res.headers['access-control-allow-headers']).toContain('idempotency-key');
  });

  it('gives other origins no CORS headers', async () => {
    const res = await request(newApp()).get('/v1/health').set('Origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
