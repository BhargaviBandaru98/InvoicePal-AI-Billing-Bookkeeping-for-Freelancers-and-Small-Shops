import type { ExpenseReading } from '../../src/agents/extractor/expense.js';
import type { ExpenseNoteReading } from '../../src/agents/extractor/expense-note.js';
import type { PhotoReading } from '../../src/agents/extractor/photo.js';
import { DelayedError, type Job } from 'bullmq';
import type { Express } from 'express';
import { pino } from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Extraction } from '../../src/agents/extraction.js';
import { ProviderLimited, type ModelCall } from '../../src/ai/model.js';
import type { Provider } from '../../src/ai/providers.js';
import { createAiRouter } from '../../src/ai/router.js';
import { createSpeechRouter } from '../../src/ai/speech.js';
import { addDays, DEFAULT_DUE_DAYS, indiaDate } from '../../src/domain/invoice.js';
import { createApp } from '../../src/http/app.js';
import type { CaptureJobData } from '../../src/queue/queues.js';
import { captureProcessor, processCapture, type AiSettings } from '../../src/worker/processors/capture.js';
import {
  fakeAccounts,
  memoryAiUsage,
  memoryFiles,
  memoryProviderQuota,
  memoryRuns,
  memoryStores,
  noAi,
  pdfDeps,
  validSetup,
} from '../fakes.js';

const logger = pino({ level: 'silent' });
const as = (uid: string) => ({ Authorization: `Bearer valid:${uid}` });

let app: Express;
let stores: ReturnType<typeof memoryStores>;
let runs: ReturnType<typeof memoryRuns>;
let files: ReturnType<typeof memoryFiles>;
let accounts: ReturnType<typeof fakeAccounts>;
let businessId: string;
let keys = 0;
const key = () => `capture-key-${String(++keys).padStart(8, '0')}`;

beforeEach(async () => {
  stores = memoryStores();
  runs = memoryRuns();
  files = memoryFiles();
  accounts = fakeAccounts();
  app = createApp({ logger, version: 'test', checks: [], accounts, ...stores, ...pdfDeps(), files });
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

const deps = () => ({
  captures: stores.captures,
  masters: stores.masters,
  expenses: stores.expenses,
  runs,
  files,
  accounts: accounts.store,
  invoices: stores.invoices,
  ai: noAi(),
});
const process = (captureId: string) => processCapture(deps(), { businessId, captureId, jobId: captureId });
/** The Extractor's runs only; the Ledger agent's are checked in its own tests. */
const extractorRuns = () => runs.runs.filter((r) => r.agent === 'extractor');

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
      fileKey: null,
      transcript: null,
      extraction: null,
      expense: null,
      sure: null,
      aiBusyUntil: null,
      invoiceId: null,
      flags: [],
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
    expect(extractorRuns()).toEqual([
      expect.objectContaining({
        businessId,
        agent: 'extractor',
        version: '8',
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
    expect(steps).toEqual(['extracting', 'matching']);
  });

  it('resumes after a crash without reading the bill again, and leaves a finished capture alone', async () => {
    const { body } = await capture('2 kg chawal');
    // A crash after the extraction was saved, before the capture was marked ready.
    const crashing = { ...stores.captures, finish: async () => Promise.reject(new Error('worker killed')) };
    await expect(processCapture({ ...deps(), captures: crashing }, { businessId, captureId: body.id, jobId: null })).rejects.toThrow();
    // The reading and the draft were saved before the crash: neither is made again.
    expect(runs.runs.map((r) => r.step)).toEqual(['extract', 'match', 'draft']);
    expect(await process(body.id)).toEqual({ status: 'ready', sure: true });
    expect(runs.runs).toHaveLength(3);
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
    // The Agent runs page shows the job once; the error's text stays in Sentry (D23).
    expect(runs.runs.filter((r) => r.agent === 'capture')).toEqual([
      expect.objectContaining({ step: 'job', captureId: body.id, error: 'processing_failed: Error', output: null }),
    ]);
  });
});

const NOW = Date.parse('2026-12-12T05:00:00Z');
const aiReading: Extraction = {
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
    visionModel: null,
    adapter: { call: async (call) => (calls.push(call), { text: await reply(call), tokens: 42 }) },
  };
  const ai: AiSettings = {
    router: createAiRouter({ providers: [groq], quota: memoryProviderQuota(), clock: () => NOW }),
    speech: noAi().speech,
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
    expect(extractorRuns().map((r) => [r.step, r.model, r.promptVersion, r.tokens, r.error])).toEqual([
      ['extract', null, null, null, null],
      ['readWithAi', 'groq:groq-model', 'extract-4', 42, null],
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
    expect(runs.runs.filter((r) => r.model !== null)).toEqual([]);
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
    expect(extractorRuns().slice(1).map((r) => [r.model, r.error])).toEqual([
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

describe('POST /v1/uploads (D20)', () => {
  const upload = (body: object, uid = 'a') => request(app).post('/v1/uploads').set(as(uid)).send(body);

  it('gives a 15-minute link to upload a voice note or photo under the business folder', async () => {
    const res = await upload({ kind: 'audio', contentType: 'audio/webm', size: 120_000 });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      fileKey: expect.stringMatching(new RegExp(`^captures/${businessId}/audio/[0-9a-f-]{36}\\.webm$`)),
      uploadUrl: expect.stringContaining('expires=900'),
      headers: { 'Content-Type': 'audio/webm' },
      expiresAt: expect.any(String),
    });
    expect(Date.parse(res.body.expiresAt) - Date.now()).toBeGreaterThan(14 * 60_000);
    expect((await upload({ kind: 'image', contentType: 'image/png', size: 5 })).body.fileKey).toMatch(/\/image\/.+\.png$/);
  });

  it('refuses other types, files over 10 MB, and asking too often', async () => {
    expect((await upload({ kind: 'audio', contentType: 'image/png', size: 5 })).status).toBe(400);
    expect((await upload({ kind: 'image', contentType: 'image/gif', size: 5 })).status).toBe(400);
    expect((await upload({ kind: 'image', contentType: 'image/png', size: 10 * 1024 * 1024 + 1 })).status).toBe(400);
    expect((await request(app).post('/v1/uploads').send({ kind: 'image', contentType: 'image/png', size: 5 })).status).toBe(401);
    const limited = createApp({
      logger,
      version: 'test',
      checks: [],
      accounts: fakeAccounts({ rateLimit: async () => 120 }),
      ...memoryStores(),
      ...pdfDeps(),
    });
    await request(limited).post('/v1/business').set(as('a')).send(validSetup());
    const res = await request(limited).post('/v1/uploads').set(as('a')).send({ kind: 'image', contentType: 'image/png', size: 5 });
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('120');
  });
});

/** Uploads a file the way the app does: a link from the API, then the bytes to storage. */
async function uploaded(kind: 'audio' | 'image', contentType: string, bytes = new Uint8Array([1, 2, 3])) {
  const { body } = await request(app).post('/v1/uploads').set(as('a')).send({ kind, contentType, size: bytes.length });
  await files.put(body.fileKey, bytes, contentType);
  return body.fileKey as string;
}

const fileCapture = (kind: 'audio' | 'image', fileKey: string, k = key()) =>
  request(app).post('/v1/captures').set(as('a')).set('Idempotency-Key', k).send({ kind, intent: 'sale', fileKey });

describe('POST /v1/captures with a voice note or photo (D20)', () => {
  it('saves a capture for an uploaded file', async () => {
    const fileKey = await uploaded('audio', 'audio/webm');
    const res = await fileCapture('audio', fileKey);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ kind: 'audio', text: null, fileKey, transcript: null, status: 'queued' });
    expect(stores.captureQueue.requests).toHaveLength(1);
  });

  it('refuses a file that was not uploaded, is of another kind or business, or is too large', async () => {
    const fileKey = await uploaded('audio', 'audio/webm');
    expect((await fileCapture('image', fileKey)).status).toBe(400);
    const missing = fileKey.replace(/[0-9a-f]{8}-/, '00000000-');
    expect((await fileCapture('audio', missing)).body.error.details).toEqual([{ path: 'fileKey', message: 'Upload the file first' }]);
    const other = fileKey.replace(businessId, 'f'.repeat(24));
    await files.put(other, new Uint8Array([1]), 'audio/webm');
    expect((await fileCapture('audio', other)).status).toBe(400);
    expect((await fileCapture('audio', '../secret.webm')).status).toBe(400);
    const big = await uploaded('image', 'image/png');
    await files.put(big, new Uint8Array(10 * 1024 * 1024 + 1), 'image/png');
    expect((await fileCapture('image', big)).body.error.details).toEqual([{ path: 'fileKey', message: 'At most 10 MB' }]);
    const wrongType = await uploaded('image', 'image/png');
    await files.put(wrongType, new Uint8Array([1]), 'text/html');
    expect((await fileCapture('image', wrongType)).status).toBe(400);
  });

  it('needs text for a typed bill and a fileKey for a file, never both', async () => {
    const fileKey = await uploaded('audio', 'audio/webm');
    const send = (body: object) => request(app).post('/v1/captures').set(as('a')).set('Idempotency-Key', key()).send(body);
    expect((await send({ kind: 'text', intent: 'sale' })).status).toBe(400);
    expect((await send({ kind: 'text', intent: 'sale', text: '2 kg rice', fileKey })).status).toBe(400);
    expect((await send({ kind: 'audio', intent: 'sale' })).status).toBe(400);
    expect((await send({ kind: 'audio', intent: 'sale', fileKey, text: 'x' })).status).toBe(400);
  });
});

/** Groq Whisper answering with heard(); every voice note it gets is kept. */
function withSpeech(heard: () => Promise<string>, over: Partial<AiSettings> = {}) {
  const notes: { model: string; contentType: string; fileName: string; size: number; language: string | null }[] = [];
  const speech = createSpeechRouter({
    providers: [
      {
        name: 'groq',
        model: 'whisper-test',
        perMinute: 20,
        perDay: 2000,
        adapter: {
          async transcribe(call) {
            notes.push({ model: call.model, contentType: call.contentType, fileName: call.fileName, size: call.bytes.length, language: call.language });
            return { text: await heard() };
          },
        },
      },
    ],
    quota: memoryProviderQuota(),
    clock: () => NOW,
  });
  const ai: AiSettings = { ...noAi(), speech, ...over };
  const run = (captureId: string) => processCapture({ ...deps(), ai, clock: () => NOW }, { businessId, captureId, jobId: captureId });
  return { ai, notes, run };
}

describe('reading a voice note (D4, D20)', () => {
  it('turns the note into text, keeps it, then reads the bill from it', async () => {
    const fileKey = await uploaded('audio', 'audio/mp4');
    const { body } = await fileCapture('audio', fileKey);
    const { notes, run } = withSpeech(async () => '  Ravi Kumar ko 2 kilo chawal 120 ');
    expect(await run(body.id)).toEqual({ status: 'ready', sure: true });
    expect(notes).toEqual([{ model: 'whisper-test', contentType: 'audio/mp4', fileName: expect.stringMatching(/\.m4a$/), size: 3, language: null }]);
    expect(await stores.captures.get(businessId, body.id)).toMatchObject({
      status: 'ready',
      transcript: 'Ravi Kumar ko 2 kilo chawal 120',
      extraction: { party: { name: 'Ravi Kumar' }, items: [{ quantity: 2, unit: 'KGS' }] },
    });
    expect(runs.runs.map((r) => [r.step, r.model])).toEqual([
      ['transcribe', 'groq:whisper-test'],
      ['extract', null],
      ['match', null],
      ['draft', null],
    ]);
  });

  it('tells speech-to-text the language the app is shown in, and takes one only for a voice note', async () => {
    const send = (body: object) => request(app).post('/v1/captures').set(as('a')).set('Idempotency-Key', key()).send(body);
    const { body } = await send({ kind: 'audio', intent: 'sale', fileKey: await uploaded('audio', 'audio/webm'), language: 'te' });
    expect(body).not.toHaveProperty('language');
    const { notes, run } = withSpeech(async () => '2 kilo chawal');
    await run(body.id);
    expect(notes.map((n) => n.language)).toEqual(['te']);
    expect((await send({ kind: 'text', intent: 'sale', text: '2 kg rice', language: 'te' })).status).toBe(400);
    expect((await send({ kind: 'audio', intent: 'sale', fileKey: await uploaded('audio', 'audio/webm'), language: 'ta' })).status).toBe(400);
  });

  it('does not send the note again when the job runs again after the transcript was saved', async () => {
    const fileKey = await uploaded('audio', 'audio/webm');
    const { body } = await fileCapture('audio', fileKey);
    const { notes, ai } = withSpeech(async () => '2 kilo chawal');
    const crashing = { ...stores.captures, finish: async () => Promise.reject(new Error('worker killed')) };
    const target = { businessId, captureId: body.id, jobId: null };
    await expect(processCapture({ ...deps(), ai, captures: crashing }, target)).rejects.toThrow();
    expect(await processCapture({ ...deps(), ai }, target)).toEqual({ status: 'ready', sure: true });
    expect(notes).toHaveLength(1);
  });

  it('fails as ai_unavailable when AI is off, not set up or used up today, without sending the note', async () => {
    for (const over of [{ enabled: false }, { dailyLimit: 0 }]) {
      const { body } = await fileCapture('audio', await uploaded('audio', 'audio/webm'));
      const { notes, run } = withSpeech(async () => '2 kilo chawal', over);
      expect(await run(body.id)).toEqual({ status: 'failed' });
      expect(notes).toHaveLength(0);
      expect(await stores.captures.get(businessId, body.id)).toMatchObject({ status: 'failed', error: 'ai_unavailable' });
    }
    const { body } = await fileCapture('audio', await uploaded('audio', 'audio/webm'));
    expect(await process(body.id)).toEqual({ status: 'failed' });
  });

  it('fails as transcription_failed when nothing is heard after the retry', async () => {
    const { body } = await fileCapture('audio', await uploaded('audio', 'audio/webm'));
    const { notes, run } = withSpeech(async () => '   ');
    expect(await run(body.id)).toEqual({ status: 'failed' });
    expect(notes).toHaveLength(2);
    expect(await stores.captures.get(businessId, body.id)).toMatchObject({ error: 'transcription_failed', transcript: null });
  });

  it('waits while speech-to-text is out of quota', async () => {
    const { body } = await fileCapture('audio', await uploaded('audio', 'audio/webm'));
    const { run } = withSpeech(async () => Promise.reject(new ProviderLimited(30_000)));
    expect(await run(body.id)).toEqual({ status: 'waiting', until: NOW + 30_000 });
    expect(await stores.captures.get(businessId, body.id)).toMatchObject({ status: 'processing', aiBusyUntil: new Date(NOW + 30_000) });
  });
});

describe('reading a photo (D20, D29)', () => {
  /** What a model copies from a photo: the same bill as aiReading, its row amount before 5% GST. */
  const photoReading: PhotoReading = {
    language: 'en',
    party: { name: 'Ravi Kumar', confidence: 0.9 },
    items: [{ name: 'Sona Masoori Rice', quantity: 2, unit: 'kg', rate: 50, amount: 100, confidence: 0.9 }],
    taxAdded: 5,
    discount: null,
    total: 105,
    notes: null,
  };
  const photoAi = (visionModel: string | null, trainsOnData = false, reading: PhotoReading | ExpenseReading = photoReading) => {
    const calls: ModelCall[] = [];
    const provider: Provider = {
      name: 'groq',
      model: 'text-model',
      perMinute: 30,
      perDay: 100,
      trainsOnData,
      visionModel,
      adapter: { call: async (call) => (calls.push(call), { text: JSON.stringify(reading), tokens: 900 }) },
    };
    const ai: AiSettings = { ...noAi(), router: createAiRouter({ providers: [provider], quota: memoryProviderQuota(), clock: () => NOW }) };
    return { ai, calls };
  };

  it('sends the photo to a vision model on a provider that does not use our data', async () => {
    const { body } = await fileCapture('image', await uploaded('image', 'image/jpeg', new Uint8Array([9, 9])));
    const { ai, calls } = photoAi('vision-model');
    const target = { businessId, captureId: body.id, jobId: null };
    expect(await processCapture({ ...deps(), ai, clock: () => NOW }, target)).toEqual({ status: 'ready', sure: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ model: 'vision-model', image: { contentType: 'image/jpeg', bytes: new Uint8Array([9, 9]) } });
    expect(await stores.captures.get(businessId, body.id)).toMatchObject({ extractedBy: 'ai',
      extraction: { party: { name: 'Ravi Kumar' }, items: [{ quantity: 2, rate: 52.5 }], statedTotal: 105 },
    });
    expect(runs.runs.map((r) => [r.step, r.model])).toEqual([
      ['readPhoto', 'groq:vision-model'],
      ['match', null],
      ['draft', null],
    ]);
  });

  it('leaves the photo for the owner to enter when no provider may read it', async () => {
    for (const ai of [photoAi(null), photoAi('vision-model', true), photoAi('vision-model')].map((p, i) =>
      i === 2 ? { ...p, ai: { ...p.ai, enabled: false } } : p,
    )) {
      const { body } = await fileCapture('image', await uploaded('image', 'image/png'));
      expect(await processCapture({ ...deps(), ai: ai.ai, clock: () => NOW }, { businessId, captureId: body.id, jobId: null })).toEqual({
        status: 'ready',
        sure: false,
      });
      expect(ai.calls).toHaveLength(0);
      expect(await stores.captures.get(businessId, body.id)).toMatchObject({ status: 'ready', extraction: null });
    }
  });

  describe('of a purchase bill, as an expense (FR-6.1, D30)', () => {
    const expenseReading: ExpenseReading = {
      vendor: 'SRI  TRADERS',
      date: '2026-12-10',
      total: 1050,
      cgst: 25,
      sgst: 25,
      igst: null,
      category: 'stock_purchase',
      confidence: 0.9,
    };
    const expensePhoto = async () => {
      const fileKey = await uploaded('image', 'image/jpeg', new Uint8Array([9, 9]));
      const res = await request(app)
        .post('/v1/captures')
        .set(as('a'))
        .set('Idempotency-Key', key())
        .send({ kind: 'image', intent: 'expense', fileKey });
      return { businessId, captureId: res.body.id as string, jobId: null };
    };
    const fields = { date: '2026-12-10', amountPaise: 105_000, gstPaise: 0, ownCategory: null, mode: 'cash', note: null };
    const addExpense = (over: object, uid = 'a') =>
      request(app)
        .post('/v1/expenses')
        .set(as(uid))
        .set('Idempotency-Key', key())
        .send({ ...fields, vendor: 'Sri Traders', category: 'rent', captureId: null, ...over });

    it('reads the date, vendor, total and GST for the owner to check, and drafts no bill', async () => {
      await addExpense({});
      const target = await expensePhoto();
      const { ai, calls } = photoAi('vision-model', false, expenseReading);
      expect(await processCapture({ ...deps(), ai, clock: () => NOW }, target)).toEqual({ status: 'ready', sure: true });
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ model: 'vision-model', image: { contentType: 'image/jpeg' } });
      // Names of the shop's own lists never go along with the photo.
      expect(JSON.stringify([calls[0]?.instructions, calls[0]?.input])).not.toContain('Sri Traders');
      const { body } = await request(app).get(`/v1/captures/${target.captureId}`).set(as('a'));
      expect(body).toMatchObject({
        status: 'ready',
        sure: true,
        extraction: null,
        invoiceId: null,
        flags: [],
        // The vendor in the spelling the shop already uses.
        expense: { date: '2026-12-10', vendor: 'Sri Traders', amountPaise: 105_000, gstPaise: 5_000, category: 'stock_purchase' },
      });
      expect(runs.runs.map((r) => [r.step, r.promptVersion])).toEqual([['readExpense', 'expense-2']]);
    });

    it('is ready without a reading when AI is off, so the owner enters it and the photo is kept', async () => {
      const target = await expensePhoto();
      expect(await processCapture(deps(), target)).toEqual({ status: 'ready', sure: false });
      expect(await stores.captures.get(businessId, target.captureId)).toMatchObject({ status: 'ready', expense: null });
      expect((await addExpense({ captureId: target.captureId })).body.captureId).toBe(target.captureId);
    });

    it('waits while every provider is out of quota, and is not read again once read', async () => {
      const target = await expensePhoto();
      const { ai, calls } = photoAi('vision-model', false, expenseReading);
      const busy: AiSettings = {
        ...ai,
        router: createAiRouter({
          providers: [
            {
              name: 'groq',
              model: 'text-model',
              perMinute: 30,
              perDay: 100,
              trainsOnData: false,
              visionModel: 'vision-model',
              adapter: { call: async () => Promise.reject(new ProviderLimited(60_000)) },
            },
          ],
          quota: memoryProviderQuota(),
          clock: () => NOW,
        }),
      };
      expect(await processCapture({ ...deps(), ai: busy, clock: () => NOW }, target)).toMatchObject({ status: 'waiting' });
      expect((await stores.captures.get(businessId, target.captureId))?.aiBusyUntil).not.toBeNull();
      await stores.captures.saveExpense(businessId, target.captureId, { ...fields, vendor: null, category: null, date: null, mode: null }, false);
      expect(await processCapture({ ...deps(), ai, clock: () => NOW }, target)).toEqual({ status: 'ready', sure: false });
      expect(calls).toHaveLength(0);
    });

    it("keeps only an expense photo of the shop's own, and shows it to no one else", async () => {
      const { captureId } = await expensePhoto();
      const sale = (await fileCapture('image', await uploaded('image', 'image/jpeg'))).body.id as string;
      const typed = (await capture('2 kg chawal', key(), 'a', { intent: 'expense' })).body.id as string;
      for (const id of [sale, typed, 'f'.repeat(24), 'x']) expect((await addExpense({ captureId: id })).status, id).toBe(400);
      await request(app).post('/v1/business').set(as('b')).send(validSetup());
      expect((await addExpense({ captureId }, 'b')).status).toBe(400);

      const photo = await request(app).get(`/v1/captures/${captureId}/photo`).set(as('a')).buffer(true);
      expect(photo.status).toBe(200);
      expect(photo.headers).toMatchObject({ 'content-type': 'image/jpeg', 'cache-control': 'private, no-store' });
      expect([...photo.body]).toEqual([9, 9]);
      expect((await request(app).get(`/v1/captures/${captureId}/photo`).set(as('b'))).status).toBe(404);
      expect((await request(app).get(`/v1/captures/${captureId}/photo`)).status).toBe(401);
      expect((await request(app).get(`/v1/captures/${typed}/photo`).set(as('a'))).status).toBe(404);
      files.files.delete((await stores.captures.get(businessId, captureId))?.fileKey ?? '');
      expect((await request(app).get(`/v1/captures/${captureId}/photo`).set(as('a'))).status).toBe(404);
    });
  });
});

const noteReading: ExpenseNoteReading = {
  vendor: 'auto  anna',
  date: '2026-12-11',
  amount: 80,
  gst: null,
  category: 'transport',
  mode: 'upi',
  confidence: 0.95,
};

describe('a note about an expense (FR-6.1, D31)', () => {
  const note = async (text: string) => (await capture(text, key(), 'a', { intent: 'expense' })).body.id as string;

  it('is read by a model for the owner to check, without a bill, phone numbers or a photo to keep', async () => {
    const id = await note('Auto Anna 9876543210 ko kal 80 diye UPI se');
    const { calls, run } = withAi(async () => JSON.stringify(noteReading));
    expect(await run(id)).toEqual({ status: 'ready', sure: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.input).not.toContain('9876543210');
    expect(calls[0]?.instructions).toContain('Today is Saturday, 2026-12-12.');
    expect((await request(app).get(`/v1/captures/${id}`).set(as('a'))).body).toMatchObject({
      status: 'ready',
      sure: true,
      extraction: null,
      invoiceId: null,
      expense: { date: '2026-12-11', vendor: 'auto anna', amountPaise: 8_000, gstPaise: 0, category: 'transport', mode: 'upi' },
    });
    expect(extractorRuns().map((r) => [r.step, r.promptVersion])).toEqual([['readExpenseNote', 'expense-note-1']]);
    expect((await request(app).get(`/v1/captures/${id}/photo`).set(as('a'))).status).toBe(404);
  });

  it('is ready without a reading when AI is off or fails, so the owner fills in the form', async () => {
    const off = await note('Auto Anna 80');
    expect(await process(off)).toEqual({ status: 'ready', sure: false });
    const bad = await note('Auto Anna 80');
    expect(await withAi(async () => 'not json').run(bad)).toEqual({ status: 'ready', sure: false });
    for (const id of [off, bad]) expect(await stores.captures.get(businessId, id)).toMatchObject({ status: 'ready', expense: null });
  });
});

describe('drafting a sale with the Ledger agent (D21)', () => {
  const riceId = async () => (await stores.masters.namesForMatching(businessId)).items[0]!.id;
  const invoiceOf = async (captureId: string) => {
    const c = (await request(app).get(`/v1/captures/${captureId}`).set(as('a'))).body;
    const invoice = c.invoiceId ? (await request(app).get(`/v1/invoices/${c.invoiceId}`).set(as('a'))).body : null;
    return { capture: c, invoice };
  };
  const isMatchCall = (call: ModelCall) => call.instructions.includes('did not match');

  it('makes a draft invoice with the matched customer and item, GST worked out in code', async () => {
    const { body } = await capture('Ravi Kumar, 2 kg chawal 60');
    expect(await process(body.id)).toEqual({ status: 'ready', sure: true });
    const { capture: done, invoice } = await invoiceOf(body.id);
    expect(done).toMatchObject({ status: 'ready', invoiceId: expect.any(String), flags: [] });
    expect(invoice).toMatchObject({
      status: 'draft',
      captureId: body.id,
      customer: { name: 'Ravi Kumar', stateCode: '36' },
      interState: false,
      dueDate: addDays(indiaDate(new Date()), DEFAULT_DUE_DAYS),
      lines: [{ itemId: await riceId(), name: 'Sona Masoori Rice', unit: 'KGS', qty: 2000, ratePaise: 6000, gstRate: 500 }],
      // 120 rupees including 5% GST: 114.29 taxable, 2.86 CGST and 2.86 SGST.
      totals: { taxablePaise: 11429, cgstPaise: 286, sgstPaise: 286, totalPaise: 12000 },
    });
    expect(runs.runs.map((r) => [r.agent, r.version, r.step])).toEqual([
      ['extractor', '8', 'extract'],
      ['ledger', '3', 'match'],
      ['ledger', '3', 'draft'],
    ]);
  });

  it('makes one draft however often the job runs', async () => {
    const { body } = await capture('Ravi Kumar, 2 kg chawal 60');
    const crashing = { ...stores.captures, finish: async () => Promise.reject(new Error('worker killed')) };
    const target = { businessId, captureId: body.id, jobId: null };
    await expect(processCapture({ ...deps(), captures: crashing }, target)).rejects.toThrow();
    // The draft was saved but not yet linked when this crash happened.
    const unlinked = { ...stores.captures, saveDraft: async () => Promise.reject(new Error('worker killed')) };
    const again = await capture('Ravi Kumar, 2 kg chawal 60');
    await expect(processCapture({ ...deps(), captures: unlinked }, { ...target, captureId: again.body.id })).rejects.toThrow();
    expect(await process(body.id)).toEqual({ status: 'ready', sure: true });
    expect(await process(again.body.id)).toEqual({ status: 'ready', sure: true });
    const list = (await request(app).get('/v1/invoices').set(as('a'))).body.data;
    expect(list).toHaveLength(2);
  });

  it('drafts no bill for an expense', async () => {
    const { body } = await capture('2 kg chawal 60', key(), 'a', { intent: 'expense' });
    const { run } = withAi(async () => JSON.stringify(noteReading));
    expect(await run(body.id)).toMatchObject({ status: 'ready' });
    expect((await invoiceOf(body.id)).capture).toMatchObject({ invoiceId: null, flags: [], extraction: null });
    expect(runs.runs.map((r) => r.agent)).toEqual(['extractor']);
  });

  it('highlights an item not in the list and keeps it on the draft at GST 0', async () => {
    const { body } = await capture('2 kg mangoes 100');
    await process(body.id);
    const { capture: done, invoice } = await invoiceOf(body.id);
    expect(done.flags).toContainEqual({ code: 'item_not_matched', line: 0, said: 'mangoes' });
    expect(invoice).toMatchObject({ customerId: null, lines: [{ itemId: null, name: 'mangoes', gstRate: 0, hsnSac: null }] });
  });

  it('asks a model, on a provider that does not use our data, only for names code could not match', async () => {
    const { body } = await capture('Ravi Kumar 2 kg basmati 100');
    const { calls, run } = withAi(async (call) =>
      JSON.stringify(
        isMatchCall(call)
          ? { customer: null, items: [{ line: 0, item: 1 }] }
          : { ...aiReading, items: [{ ...aiReading.items[0], name: 'basmati', rate: 50 }] },
      ),
    );
    expect(await run(body.id)).toMatchObject({ status: 'ready' });
    expect(calls.map(isMatchCall)).toEqual([false, true]);
    // Only the leftover name and the lists go to the model; the matched customer does not.
    expect(calls[1]!.input).toContain('line 0: basmati');
    expect(calls[1]!.input).toContain('Customer said: (none)');
    expect(calls[1]!.input).toContain('1. Sona Masoori Rice (chawal)');
    const { capture: done, invoice } = await invoiceOf(body.id);
    expect(done.flags).toEqual([{ code: 'item_matched_by_ai', line: 0, said: 'basmati' }]);
    expect(invoice.lines[0]).toMatchObject({ itemId: await riceId(), name: 'Sona Masoori Rice', gstRate: 500, ratePaise: 5000 });
    expect(runs.runs.find((r) => r.step === 'matchWithAi')).toMatchObject({ agent: 'ledger', model: 'groq:groq-model', promptVersion: 'match-1' });
  });

  it('refuses a model match outside the lists and drafts without it, never waiting for a busy provider', async () => {
    for (const reply of [
      async (call: ModelCall) => (isMatchCall(call) ? JSON.stringify({ customer: null, items: [{ line: 0, item: 9 }] }) : JSON.stringify({ ...aiReading, items: [{ ...aiReading.items[0], name: 'basmati' }] })),
      async (call: ModelCall) => {
        if (isMatchCall(call)) throw new ProviderLimited(60_000);
        return JSON.stringify({ ...aiReading, items: [{ ...aiReading.items[0], name: 'basmati' }] });
      },
    ]) {
      const { body } = await capture('Ravi Kumar 2 kg basmati 100');
      const { run } = withAi(reply);
      expect(await run(body.id)).toMatchObject({ status: 'ready' });
      const { capture: done, invoice } = await invoiceOf(body.id);
      expect(done.flags).toEqual([{ code: 'item_not_matched', line: 0, said: 'basmati' }]);
      expect(invoice.lines[0]).toMatchObject({ itemId: null, name: 'basmati' });
    }
  });

  it('never sends names to a provider that uses our data', async () => {
    const calls: ModelCall[] = [];
    const gemini: Provider = {
      name: 'gemini',
      model: 'gemini-model',
      perMinute: 5,
      perDay: 20,
      trainsOnData: true,
      visionModel: null,
      adapter: { call: async (call) => (calls.push(call), { text: JSON.stringify({ ...aiReading, items: [{ ...aiReading.items[0], name: 'basmati' }] }), tokens: 1 }) },
    };
    const ai: AiSettings = { ...noAi(), router: createAiRouter({ providers: [gemini], quota: memoryProviderQuota(), clock: () => NOW }) };
    const { body } = await capture('Ravi Kumar 2 kg basmati 100');
    expect(await processCapture({ ...deps(), ai, clock: () => NOW }, { businessId, captureId: body.id, jobId: null })).toMatchObject({ status: 'ready' });
    expect(calls.map(isMatchCall)).toEqual([false]);
    expect((await invoiceOf(body.id)).capture.flags).toEqual([{ code: 'item_not_matched', line: 0, said: 'basmati' }]);
  });

  it('flags a total said that differs, and drops a discount larger than its line', async () => {
    const { body } = await capture('Ravi Kumar 2 kg chawal 60');
    const { run } = withAi(async () => '', {});
    await stores.captures.saveExtraction(
      businessId,
      body.id,
      { ...aiReading, items: [{ ...aiReading.items[0]!, name: 'chawal', rate: 60, discount: 500 }], statedTotal: 150 },
      true,
      'ai',
    );
    expect(await run(body.id)).toMatchObject({ status: 'ready' });
    const { capture: done, invoice } = await invoiceOf(body.id);
    expect(done.flags).toEqual([
      { code: 'discount_dropped', line: 0, said: null },
      { code: 'total_differs', line: null, said: '150' },
    ]);
    expect(invoice).toMatchObject({ lines: [{ discount: null }], totals: { totalPaise: 12000 } });
  });
});
