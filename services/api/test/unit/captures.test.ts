import { DelayedError, type Job } from 'bullmq';
import type { Express } from 'express';
import { pino } from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { ProviderLimited, type ModelCall } from '../../src/ai/model.js';
import type { Provider } from '../../src/ai/providers.js';
import { createAiRouter } from '../../src/ai/router.js';
import { createApp } from '../../src/http/app.js';
import type { CaptureJobData } from '../../src/queue/queues.js';
import { captureProcessor, processCapture, type AiSettings } from '../../src/worker/processors/capture.js';
import { fakeAccounts, memoryAiUsage, memoryProviderQuota, memoryRuns, memoryStores, noAi, pdfDeps, validSetup } from '../fakes.js';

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

const deps = () => ({ captures: stores.captures, masters: stores.masters, runs, ai: noAi() });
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
      aiBusyUntil: null,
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
        version: '2',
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

const NOW = Date.parse('2026-12-12T05:00:00Z');
const aiReading = {
  intent: 'sale',
  language: 'en',
  party: { name: 'Ravi Kumar', confidence: 0.9 },
  items: [{ name: 'Sona Masoori Rice', quantity: 2, unit: 'kg', rate: 50, discount: null, confidence: 0.9 }],
  statedTotal: null,
  notes: null,
};

/** One provider answering with reply(); every call it gets is kept. */
function withAi(reply: (call: ModelCall) => Promise<string>, over: Partial<AiSettings> = {}) {
  const calls: ModelCall[] = [];
  const groq: Provider = {
    name: 'groq',
    model: 'groq-model',
    perMinute: 30,
    perDay: 100,
    trainsOnData: false,
    adapter: { call: async (call) => (calls.push(call), { text: await reply(call), tokens: 42 }) },
  };
  const ai: AiSettings = {
    router: createAiRouter({ providers: [groq], quota: memoryProviderQuota(), clock: () => NOW }),
    usage: memoryAiUsage(),
    enabled: true,
    dailyLimit: 20,
    ...over,
  };
  const run = (captureId: string) => processCapture({ ...deps(), ai, clock: () => NOW }, { businessId, captureId, jobId: captureId });
  return { ai, calls, run };
}

describe('reading a capture with the AI router (D19)', () => {
  it('sends a bill our parser is not sure of to a model and keeps its reading when it matches', async () => {
    const { body } = await capture('Ravi Kumar 2 kg rice 100');
    const { calls, run } = withAi(async () => JSON.stringify(aiReading));
    expect(await run(body.id)).toEqual({ status: 'ready', sure: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.input).toBe('Ravi Kumar 2 kg rice 100');
    expect(calls[0]!.instructions).toContain('intent is "sale"');
    expect(await stores.captures.get(businessId, body.id)).toMatchObject({
      status: 'ready',
      sure: true,
      extractedBy: 'ai',
      extraction: { party: { name: 'Ravi Kumar' }, items: [{ name: 'Sona Masoori Rice', rate: 50 }] },
    });
    expect(runs.runs.map((r) => [r.step, r.model, r.promptVersion, r.tokens, r.error])).toEqual([
      ['extract', null, null, null, null],
      ['readWithAi', 'groq:groq-model', 'extract-1', 42, null],
    ]);
  });

  it('keeps the owner\'s choice of sale or expense and highlights what does not match', async () => {
    const { body } = await capture('2 kg mangoes 100');
    const { run } = withAi(async () => JSON.stringify({ ...aiReading, intent: 'expense', items: [{ ...aiReading.items[0], name: 'mangoes' }] }));
    expect(await run(body.id)).toEqual({ status: 'ready', sure: false });
    expect(await stores.captures.get(businessId, body.id)).toMatchObject({ extractedBy: 'ai', extraction: { intent: 'sale' } });
    expect(runs.runs[1]!.output).toMatchObject({ kind: 'read', unsure: ['item not in the list'] });
  });

  it('never sends a sure bill, and sends none when switched off or over the daily limit', async () => {
    const sure = await capture('Ravi Kumar ko 2 kilo chawal 120');
    const unsure = [await capture('2 kg rice 100'), await capture('3 kg rice 150')];
    const first = withAi(async () => JSON.stringify(aiReading));
    expect(await first.run(sure.body.id)).toEqual({ status: 'ready', sure: true });
    const off = withAi(async () => JSON.stringify(aiReading), { enabled: false });
    expect(await off.run(unsure[0]!.body.id)).toEqual({ status: 'ready', sure: false });
    const limited = withAi(async () => JSON.stringify(aiReading), { dailyLimit: 0 });
    expect(await limited.run(unsure[1]!.body.id)).toEqual({ status: 'ready', sure: false });
    expect([first.calls, off.calls, limited.calls].map((c) => c.length)).toEqual([0, 0, 0]);
    expect(runs.runs.every((r) => r.step === 'extract')).toBe(true);
  });

  it('waits while every provider is busy, shows it, then reads the bill', async () => {
    const { body } = await capture('2 kg rice 100');
    let busy = true;
    const { run } = withAi(async () => {
      if (busy) throw new ProviderLimited(60_000);
      return JSON.stringify(aiReading);
    });
    expect(await run(body.id)).toEqual({ status: 'waiting', until: NOW + 60_000 });
    const waiting = await request(app).get(`/v1/captures/${body.id}`).set(as('a'));
    expect(waiting.body).toMatchObject({
      status: 'processing',
      step: 'extracting',
      aiBusyUntil: '2026-12-12T05:01:00.000Z',
      // Our parser's reading, for the owner to finish by hand meanwhile.
      extraction: { items: [{ name: 'rice', quantity: 2 }] },
      sure: false,
    });
    expect(waiting.body).not.toHaveProperty('extractedBy');
    busy = false;
    // Still cooling down: the job waits again without calling the provider.
    expect(await run(body.id)).toEqual({ status: 'waiting', until: NOW + 60_000 });
  });

  it('finishes with our parser\'s reading when no provider is left on the next run', async () => {
    const { body } = await capture('2 kg rice 100');
    let calls = 0;
    const { run, ai } = withAi(async () => {
      if (++calls === 1) throw new ProviderLimited(1);
      return JSON.stringify(aiReading);
    });
    expect(await run(body.id)).toMatchObject({ status: 'waiting' });
    const later = { ...deps(), ai: { ...ai, router: createAiRouter({ providers: [], quota: memoryProviderQuota() }) } };
    // A run with no provider left finishes with our parser's reading rather than waiting for ever.
    expect(await processCapture(later, { businessId, captureId: body.id, jobId: null })).toEqual({ status: 'ready', sure: false });
    expect(await stores.captures.get(businessId, body.id)).toMatchObject({ status: 'ready', aiBusyUntil: null, extractedBy: 'parser' });
  });

  it('leaves our parser\'s reading for the owner when the model fails after its retry', async () => {
    const { body } = await capture('2 kg rice 100');
    const { run } = withAi(async () => 'not json');
    expect(await run(body.id)).toEqual({ status: 'ready', sure: false });
    expect(await stores.captures.get(businessId, body.id)).toMatchObject({ status: 'ready', extractedBy: 'parser' });
    // Each failed provider call and each failed try is on record.
    expect(runs.runs.slice(1).map((r) => [r.model, r.error])).toEqual([
      ['groq:groq-model', 'groq: reply not valid: not JSON'],
      [null, 'groq: reply not valid: not JSON'],
      ['groq:groq-model', 'groq: reply not valid: not JSON'],
      [null, 'groq: reply not valid: not JSON'],
    ]);
  });

  it('puts a waiting job back in the queue without using up an attempt', async () => {
    const { body } = await capture('2 kg rice 100');
    const { ai } = withAi(async () => Promise.reject(new ProviderLimited(60_000)));
    const delays: [number, string | undefined][] = [];
    const job = {
      id: body.id,
      data: { businessId, captureId: body.id },
      attemptsMade: 0,
      opts: { attempts: 3 },
      moveToDelayed: async (at: number, token?: string) => void delays.push([at, token]),
    } as unknown as Job<CaptureJobData>;
    await expect(captureProcessor({ ...deps(), ai, clock: () => NOW })(job, 'token-1')).rejects.toBeInstanceOf(DelayedError);
    expect(delays).toEqual([[NOW + 60_000, 'token-1']]);
    expect((await stores.captures.get(businessId, body.id))!.status).toBe('processing');
  });
});

describe('GET /v1/ai/usage (D19)', () => {
  it('shows the business how many AI captures are left today', async () => {
    expect((await request(app).get('/v1/ai/usage').set(as('a'))).body).toEqual({ enabled: true, limit: 20, used: 0, left: 20 });
    await stores.ai.usage.claim(businessId, 'c1', 20, Date.now());
    expect((await request(app).get('/v1/ai/usage').set(as('a'))).body).toEqual({ enabled: true, limit: 20, used: 1, left: 19 });
    expect((await request(app).get('/v1/ai/usage')).status).toBe(401);
    expect((await request(app).get('/v1/ai/usage').set(as('new-user'))).status).toBe(404);
  });
});
