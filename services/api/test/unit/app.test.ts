import { pino } from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp, type ReadinessCheck } from '../../src/http/app.js';
import { fakeAccounts, memoryMasters, memoryInvoices, pdfDeps } from '../fakes.js';

const logger = pino({ level: 'silent' });
const up: ReadinessCheck = { name: 'mongo', check: async () => {} };
const down: ReadinessCheck = {
  name: 'redis',
  check: async () => {
    throw new Error('connection refused');
  },
};

describe('GET /v1/health', () => {
  it('answers ok with the version', async () => {
    const res = await request(createApp({ accounts: fakeAccounts(), masters: memoryMasters(), invoices: memoryInvoices(), ...pdfDeps(), logger, version: '1.2.3', checks: [] })).get('/v1/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', version: '1.2.3' });
  });
});

describe('GET /v1/ready', () => {
  it('is ready when every check passes', async () => {
    const res = await request(createApp({ accounts: fakeAccounts(), masters: memoryMasters(), invoices: memoryInvoices(), ...pdfDeps(), logger, version: 'test', checks: [up] })).get('/v1/ready');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ready', checks: { mongo: 'up' } });
  });

  it('returns 503 and names the failing dependency', async () => {
    const res = await request(createApp({ accounts: fakeAccounts(), masters: memoryMasters(), invoices: memoryInvoices(), ...pdfDeps(), logger, version: 'test', checks: [up, down] })).get('/v1/ready');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'not_ready', checks: { mongo: 'up', redis: 'down' } });
  });
});

describe('request IDs and errors', () => {
  const app = createApp({ accounts: fakeAccounts(), masters: memoryMasters(), invoices: memoryInvoices(), ...pdfDeps(), logger, version: 'test', checks: [] });

  it('echoes a valid incoming request ID', async () => {
    const res = await request(app).get('/v1/health').set('x-request-id', 'abc-123');
    expect(res.headers['x-request-id']).toBe('abc-123');
  });

  it('replaces an unsafe request ID with a new one', async () => {
    const res = await request(app).get('/v1/health').set('x-request-id', 'bad id <script>');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('returns the standard error shape for unknown routes', async () => {
    const res = await request(app).get('/v1/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('not_found');
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
  });

  it('rejects malformed JSON with 400', async () => {
    const res = await request(app).post('/v1/health').set('content-type', 'application/json').send('{bad');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('invalid_json');
  });
});
