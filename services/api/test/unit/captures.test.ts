import type { Job } from 'bullmq';
import type { Express } from 'express';
import { pino } from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/http/app.js';
import type { CaptureJobData } from '../../src/queue/queues.js';
import { captureProcessor, processCapture } from '../../src/worker/processors/capture.js';
import { fakeAccounts, memoryRuns, memoryStores, pdfDeps, validSetup } from '../fakes.js';

const logger = pino({ level: 'silent' });
const as = (uid: string) => ({ Authorization: `Bearer valid:${uid}` });

let app: Express;
let stores: ReturnType<typeof memoryStores>;
let runs: ReturnType<typeof memoryRuns>;
let businessId: string;
let keys = 0;
const key = () => `capture-key-${String(++keys).padStart(8, '0')}`;

beforeEach(async () => {
  stores = memoryStores();
  runs = memoryRuns();
  app = createApp({ logger, version: 'test', checks: [], accounts: fakeAccounts(), ...stores, ...pdfDeps() });
  const setup = await request(app).post('/v1/business').set(as('a')).send(validSetup());
  businessId = setup.body.business.id;
  await request(app).post('/v1/customers').set(as('a')).send({ name: 'Ravi Kumar', stateCode: '36' });
  await request(app)
    .post('/v1/items')
    .set(as('a'))
    .send({ name: 'Sona Masoori Rice', aliases: ['chawal'], unit: 'KGS', ratePaise: 6050, rateIncludesTax: true, gstRate: 500 });
});

const capture = (text: string, k = key(), uid = 'a', over: object = {}) =>
  request(app).post('/v1/captures').set(as(uid)).set('Idempotency-Key', k).send({ kind: 'text', intent: 'sale', text, ...over });

const deps = () => ({ captures: stores.captures, masters: stores.masters, runs });
const process = (captureId: string) => processCapture(deps(), { businessId, captureId, jobId: captureId });

describe('POST /v1/captures (D18)', () => {
  it('saves a typed bill as queued and asks the worker to read it', async () => {
    const res = await capture('Ravi Kumar, 2 kg chawal 60');
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{24}$/),
      kind: 'text',
      intent: 'sale',
      status: 'queued',
      step: null,
      text: 'Ravi Kumar, 2 kg chawal 60',
      extraction: null,
      sure: null,
      error: null,
      createdAt: '2026-12-12T05:00:00.000Z',
      updatedAt: '2026-12-12T05:00:00.000Z',
    });
    expect(stores.captureQueue.requests).toEqual([{ businessId, captureId: res.body.id }]);
  });

  it('returns the first capture for a repeated key, asking for the job again only while it is queued', async () => {
    const k = key();
    const first = await capture('2 kg chawal', k);
    const again = await capture('something else', k);
    expect(again.status).toBe(200);
    expect(again.body).toEqual(first.body);
    expect(stores.captureQueue.requests).toHaveLength(2);
    await process(first.body.id);
    expect((await capture('2 kg chawal', k)).body.status).toBe('ready');
    expect(stores.captureQueue.requests).toHaveLength(2);
  });

  it('checks the key and the body', async () => {
    const noKey = await request(app).post('/v1/captures').set(as('a')).send({ kind: 'text', intent: 'sale', text: 'x' });
    expect(noKey.status).toBe(400);
    expect(noKey.body.error.details).toEqual([{ path: 'Idempotency-Key', message: expect.any(String) }]);
    for (const over of [{ text: '   ' }, { text: 'x'.repeat(1001) }, { kind: 'audio' }, { intent: 'refund' }, { extra: 1 }]) {
      expect((await capture('2 kg chawal', key(), 'a', over)).status, JSON.stringify(over)).toBe(400);
    }
    expect(stores.captureQueue.requests).toEqual([]);
  });

  it('needs sign-in and a business', async () => {
    expect((await request(app).post('/v1/captures').send({})).status).toBe(401);
    expect((await capture('2 kg chawal', key(), 'nobody')).status).toBe(404);
  });
});

describe('GET /v1/captures/:id', () => {
  it('shows the capture to its own business only', async () => {
    const { body } = await capture('2 kg chawal');
    expect((await request(app).get(`/v1/captures/${body.id}`).set(as('a'))).body).toEqual(body);
    await request(app).post('/v1/business').set(as('b')).send(validSetup());
    expect((await request(app).get(`/v1/captures/${body.id}`).set(as('b'))).status).toBe(404);
    expect((await request(app).get('/v1/captures/not-an-id').set(as('a'))).status).toBe(404);
  });
});

describe('the capture job (D18)', () => {
  it('reads a bill with the parser and makes it ready', async () => {
    const { body } = await capture('Ravi Kumar, 2 kg chawal 60');
    expect(await process(body.id)).toEqual({ status: 'ready', sure: true });
    const ready = (await request(app).get(`/v1/captures/${body.id}`).set(as('a'))).body;
    expect(ready).toMatchObject({
      status: 'ready',
      step: null,
      sure: true,
      error: null,
      extraction: {
        intent: 'sale',
        language: 'hi', // "chawal" is Hindi in Latin letters
        party: { name: 'Ravi Kumar' },
        items: [{ name: 'chawal', quantity: 2, unit: 'KGS', rate: 60 }],
      },
    });
    expect(runs.runs).toEqual([
      expect.objectContaining({
        businessId,
        agent: 'extractor',
        version: '1',
        step: 'extract',
        captureId: body.id,
        jobId: body.id,
        model: null,
        costPaise: 0,
        error: null,
        output: expect.objectContaining({ sure: true, unsure: [] }),
      }),
    ]);
  });

  it('leaves a bill the parser is not sure of for the owner to finish', async () => {
    const { body } = await capture('2 kg mangoes 100');
    expect(await process(body.id)).toEqual({ status: 'ready', sure: false });
    const ready = await stores.captures.get(businessId, body.id);
    expect(ready).toMatchObject({ status: 'ready', sure: false, extraction: { items: [{ name: 'mangoes' }] } });
    expect(runs.runs[0]!.output).toMatchObject({ unsure: ['unmarked price unclear', 'item not in the list'] });
  });

  it('shows the step while it runs', async () => {
    const { body } = await capture('2 kg chawal');
    const steps: (string | null)[] = [];
    const watching = {
      ...stores.masters,
      async namesForMatching(id: string) {
        steps.push((await stores.captures.get(businessId, body.id))!.step);
        return stores.masters.namesForMatching(id);
      },
    };
    await processCapture({ ...deps(), masters: watching }, { businessId, captureId: body.id, jobId: null });
    expect(steps).toEqual(['extracting']);
  });

  it('resumes after a crash without reading the bill again, and leaves a finished capture alone', async () => {
    const { body } = await capture('2 kg chawal');
    // A crash after the extraction was saved, before the capture was marked ready.
    const crashing = { ...stores.captures, finish: async () => Promise.reject(new Error('worker killed')) };
    await expect(processCapture({ ...deps(), captures: crashing }, { businessId, captureId: body.id, jobId: null })).rejects.toThrow();
    expect(runs.runs).toHaveLength(1);
    expect(await process(body.id)).toEqual({ status: 'ready', sure: true });
    expect(runs.runs).toHaveLength(1);
    expect(await process(body.id)).toEqual({ skipped: 'done' });
    expect(await processCapture(deps(), { businessId: 'other', captureId: body.id, jobId: null })).toEqual({ skipped: 'not_found' });
  });

  it('marks the capture failed when the step fails after its retry', async () => {
    const { body } = await capture('2 kg chawal');
    const broken = {
      ...stores.masters,
      namesForMatching: async () => ({ customers: [], items: [{ id: 'x', name: 'Rice', aliases: [], unit: 'KGS' as const, ratePaise: -1 }] }),
    };
    expect(await processCapture({ ...deps(), masters: broken }, { businessId, captureId: body.id, jobId: null })).toEqual({
      status: 'failed',
    });
    expect(await stores.captures.get(businessId, body.id)).toMatchObject({ status: 'failed', error: 'extraction_failed', step: null });
    expect(runs.runs.map((r) => r.error)).toEqual([expect.stringMatching(/^not valid: items/), expect.stringMatching(/^not valid: items/)]);
  });

  it('marks the capture failed only when the last job attempt hits a database error', async () => {
    const { body } = await capture('2 kg chawal');
    const down = { ...stores.masters, namesForMatching: async () => Promise.reject(new Error('database down')) };
    const processor = captureProcessor({ ...deps(), masters: down });
    const job = (attemptsMade: number) =>
      ({ id: body.id, data: { businessId, captureId: body.id }, attemptsMade, opts: { attempts: 3 } }) as Job<CaptureJobData>;
    await expect(processor(job(0))).rejects.toThrow('database down');
    await expect(processor(job(1))).rejects.toThrow('database down');
    expect((await stores.captures.get(businessId, body.id))!.status).toBe('processing');
    await expect(processor(job(2))).rejects.toThrow('database down');
    expect(await stores.captures.get(businessId, body.id)).toMatchObject({ status: 'failed', error: 'processing_failed' });
  });
});
