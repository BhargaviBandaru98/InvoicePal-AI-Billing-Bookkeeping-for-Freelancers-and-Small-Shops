// The real MongoDB capture and agent-run stores and the real capture queue (D18): a repeated key makes one
// capture, every query is limited to one business, a capture never goes back from ready or failed, and the job
// reads a capture end to end on a real worker, with the capture's ID as the job ID.
import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { Queue, QueueEvents, Worker } from 'bullmq';
import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ProviderLimited, type ModelAdapter } from '../../src/ai/model.js';
import { createRedisAiUsage, createRedisProviderQuota } from '../../src/ai/quota.js';
import { createAiRouter } from '../../src/ai/router.js';
import { createSpeechRouter } from '../../src/ai/speech.js';
import { createMongoAgentRunStore } from '../../src/data/agent-runs.js';
import { createMongoCaptureStore } from '../../src/data/captures.js';
import { createMongoExpenseStore } from '../../src/data/expenses.js';
import { createMongoInvoiceStore } from '../../src/data/invoices.js';
import { createMongoMasterStore } from '../../src/data/masters.js';
import { connectMongo, disconnectMongo } from '../../src/data/mongo.js';
import { createCaptureQueue, QUEUE, queueBase, type CaptureJobData } from '../../src/queue/queues.js';
import { createRedis } from '../../src/queue/redis.js';
import { captureProcessor, type AiSettings } from '../../src/worker/processors/capture.js';
import type { BusinessRecord } from '../../src/data/accounts.js';
import { memoryFiles } from '../fakes.js';

let mongo: StartedMongoDBContainer;
let redisC: StartedRedisContainer;

beforeAll(async () => {
  [mongo, redisC] = await Promise.all([
    new MongoDBContainer('mongo:8').start(),
    new RedisContainer('redis:8-alpine').start(),
  ]);
  await connectMongo(`${mongo.getConnectionString()}/invoicepal_captures?directConnection=true`);
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
});

afterAll(async () => {
  await disconnectMongo();
  await Promise.all([mongo?.stop(), redisC?.stop()]);
});

const shopA = new Types.ObjectId().toString();
const shopB = new Types.ObjectId().toString();
const captures = createMongoCaptureStore();
const masters = createMongoMasterStore();
const expenses = createMongoExpenseStore();
const runs = createMongoAgentRunStore();
const invoices = createMongoInvoiceStore();
// The Ledger agent reads the business by its ID (D21); the account store has its own integration test.
const shop: BusinessRecord = {
  id: shopA,
  name: 'Lakshmi Stores',
  address: { line1: '1 Main Road', city: 'Hyderabad', pincode: '500001' },
  stateCode: '36',
  gstType: 'regular',
  gstin: null,
  billPhone: null,
  billLine: null,
  invoicePrefix: 'INV',
  language: 'en',
  reminderDefaults: { enabled: true, daysFromDue: [-1, 0, 3, 7] },
  monthStartDay: 1, keepBills: 'eight_years', keepBillsYears: null,
  billStyle: { layout: 'plain', color: 'black', font: 'sans', heading: null },
};
const accounts = { getBusiness: async (id: string) => (id === shopA ? shop : null) };
let keys = 0;
const key = () => `capture-key-${String(++keys).padStart(8, '0')}`;
const text = (t: string) => ({ kind: 'text' as const, intent: 'sale' as const, text: t });

describe('MongoDB capture store', () => {
  it('keeps what was read from the photo of an expense (D30)', async () => {
    const fileKey = `captures/${shopA}/image/${'0'.repeat(36)}.jpg`;
    const { capture } = await captures.create(shopA, key(), { kind: 'image', intent: 'expense', fileKey });
    expect(capture.expense).toBeNull();
    const expense = { date: null, vendor: 'Sri Traders', amountPaise: 105_000, gstPaise: 5_000, category: 'stock_purchase' as const, mode: null };
    expect(await captures.saveExpense(shopB, capture.id, expense, true)).toBe(false);
    expect(await captures.saveExpense(shopA, capture.id, expense, false)).toBe(true);
    expect(await captures.get(shopA, capture.id)).toMatchObject({ expense, sure: false, extractedBy: 'ai', extraction: null });
  });

  it('makes one capture for a repeated key, even at the same moment', async () => {
    const k = key();
    const results = await Promise.all([1, 2, 3].map(() => captures.create(shopA, k, text('2 kg chawal'))));
    expect(new Set(results.map((r) => r.capture.id)).size).toBe(1);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    // The same key in another shop is another capture.
    expect((await captures.create(shopB, k, text('2 kg chawal'))).created).toBe(true);
  });

  it('keeps each business to its own captures', async () => {
    const { capture } = await captures.create(shopA, key(), text('2 kg chawal'));
    expect(await captures.get(shopB, capture.id)).toBeNull();
    expect(await captures.startStep(shopB, capture.id, 'extracting')).toBe(false);
    expect(await captures.fail(shopB, capture.id, 'extraction_failed')).toBe(false);
    expect((await captures.get(shopA, capture.id))!.status).toBe('queued');
  });

  it('moves queued → processing → ready and never back, keeping the extraction', async () => {
    const { capture } = await captures.create(shopA, key(), text('2 kg chawal'));
    expect(await captures.startStep(shopA, capture.id, 'extracting')).toBe(true);
    expect(await captures.get(shopA, capture.id)).toMatchObject({ status: 'processing', step: 'extracting' });
    const extraction = {
      intent: 'sale' as const,
      language: 'hi' as const,
      party: { name: null, confidence: 0.9 },
      items: [{ name: 'chawal', quantity: 2, unit: 'KGS', rate: null, discount: null, confidence: 0.85 }],
      statedTotal: null,
      notes: null,
    };
    const until = new Date('2026-12-13T00:00:00Z');
    expect(await captures.waitForAi(shopA, capture.id, until)).toBe(true);
    expect(await captures.get(shopA, capture.id)).toMatchObject({ status: 'processing', aiBusyUntil: until });
    expect(await captures.saveExtraction(shopA, capture.id, extraction, true, 'ai')).toBe(true);
    expect(await captures.get(shopA, capture.id)).toMatchObject({ extractedBy: 'ai', aiBusyUntil: null });
    expect(await captures.finish(shopA, capture.id)).toBe(true);
    expect(await captures.get(shopA, capture.id)).toMatchObject({ status: 'ready', step: null, sure: true, extraction });
    expect(await captures.fail(shopA, capture.id, 'processing_failed')).toBe(false);
    expect(await captures.startStep(shopA, capture.id, 'extracting')).toBe(false);
    expect((await captures.get(shopA, capture.id))!.status).toBe('ready');
  });

  it('gives the names of customers and items not archived, of one business only', async () => {
    const ravi = await masters.createCustomer(shopA, {
      name: 'Ravi Kumar',
      whatsapp: '9123456789',
      gstin: null,
      stateCode: '36',
      address: null,
      language: 'te',
      remindersOff: false,
    });
    const item = {
      aliases: ['chawal'],
      hsnSac: '1006',
      unit: 'KGS' as const,
      ratePaise: 6050,
      rateIncludesTax: true,
      gstRate: 500,
      trackStock: false,
      lowStockAt: null,
      stockQty: 0,
    };
    const rice = await masters.createItem(shopA, { ...item, name: 'Sona Masoori Rice' });
    const old = await masters.createItem(shopA, { ...item, name: 'Old Rice', aliases: [] });
    await masters.saveItem(shopA, old.id, { ...item, name: 'Old Rice', aliases: [], archived: true });
    await masters.createItem(shopB, { ...item, name: 'Other shop rice' });
    expect(await masters.namesForMatching(shopA)).toEqual({
      // No phone numbers: the names are all the parser, and later a model, needs.
      customers: [{ id: ravi.id, name: 'Ravi Kumar' }],
      items: [{ id: rice.id, name: 'Sona Masoori Rice', aliases: ['chawal'], unit: 'KGS', ratePaise: 6050 }],
    });
  });
});

describe('AI quotas in Redis', () => {
  it('counts each business\'s AI captures once each, up to its limit', async () => {
    const redis = createRedis(redisC.getConnectionUrl());
    await redis.connect();
    try {
      const usage = createRedisAiUsage(redis);
      const now = Date.parse('2026-12-12T10:00:00Z');
      const claims = await Promise.all(['c1', 'c2', 'c3', 'c4'].map((c) => usage.claim(shopA, c, 3, now)));
      expect(claims.filter(Boolean)).toHaveLength(3);
      expect(await usage.claim(shopA, 'c1', 3, now)).toBe(true); // the same capture again
      expect(await usage.used(shopA, now)).toBe(3);
      // The next day in India (05:30 in UTC terms is 11:00 IST; 19:00 UTC is past midnight IST).
      expect(await usage.used(shopA, Date.parse('2026-12-12T19:00:00Z'))).toBe(0);
    } finally {
      redis.disconnect();
    }
  });

  it('skips a provider at its limit, after a 429, and switches it off after three errors', async () => {
    const redis = createRedis(redisC.getConnectionUrl());
    await redis.connect();
    try {
      const quota = createRedisProviderQuota(redis);
      const now = Date.parse('2026-12-12T10:00:30Z');
      const groq = { name: 'groq-it', perMinute: 2, perDay: 100 };
      expect(await quota.waitMs(groq, now)).toBe(0);
      await quota.take(groq.name, now);
      await quota.take(groq.name, now);
      expect(await quota.waitMs(groq, now)).toBe(30_000); // until the next minute
      const gemini = { name: 'gemini-it', perMinute: 5, perDay: 1 };
      await quota.take(gemini.name, now);
      expect(await quota.waitMs(gemini, now)).toBe(Date.parse('2026-12-13T00:00:00Z') - now);
      const or = { name: 'openrouter-it', perMinute: 5, perDay: 50 };
      await quota.coolDown(or.name, 5_000);
      expect(await quota.waitMs(or, now)).toBeGreaterThan(4_000);
      for (let i = 0; i < 3; i++) await quota.failed('broken-it');
      expect(await quota.waitMs({ name: 'broken-it', perMinute: 5, perDay: 50 }, now)).toBe('off');
    } finally {
      redis.disconnect();
    }
  });
});

const noQuota = { waitMs: async () => 0, take: async () => {}, coolDown: async () => {}, failed: async () => {}, succeeded: async () => {} };
const noProviders = (): AiSettings => ({
  router: createAiRouter({ providers: [], quota: noQuota }),
  speech: createSpeechRouter({ providers: [], quota: noQuota }),
  usage: { claim: async () => true, used: async () => 0 },
  enabled: true,
  dailyLimit: 20,
});

describe('the capture job on a real worker', () => {
  it('reads a capture once, with its ID as the job ID, and saves the agent run', async () => {
    const base = queueBase(redisC.getConnectionUrl(), 'captures-test');
    const queue = createCaptureQueue(base);
    const reader = new Queue<CaptureJobData>(QUEUE.capture, base);
    const events = new QueueEvents(QUEUE.capture, base);
    const deps = { captures, masters, expenses, runs, files: memoryFiles(), accounts, invoices, ai: noProviders() };
    const worker = new Worker<CaptureJobData>(QUEUE.capture, captureProcessor(deps), base);
    try {
      await Promise.all([events.waitUntilReady(), worker.waitUntilReady()]);
      const { capture } = await captures.create(shopA, key(), text('Ravi Kumar ko 2 kilo chawal 120'));
      await Promise.all([1, 2].map(() => queue.request({ businessId: shopA, captureId: capture.id })));
      const job = await reader.getJob(capture.id);
      expect(job).toBeDefined();
      expect(await job!.waitUntilFinished(events, 15_000)).toEqual({ status: 'ready', sure: true });
      expect(await captures.get(shopA, capture.id)).toMatchObject({
        status: 'ready',
        sure: true,
        extraction: { party: { name: 'Ravi Kumar' }, items: [{ quantity: 2, unit: 'KGS', rate: 60 }] },
      });
      const saved = await mongoose
        .model('AgentRun')
        .find({ businessId: new Types.ObjectId(shopA), captureId: new Types.ObjectId(capture.id) })
        .sort({ createdAt: 1, _id: 1 })
        .lean<{ agent: string; version: string; step: string; jobId: string; error: string | null }[]>();
      expect(saved.map((r) => [r.agent, r.step, r.error])).toEqual([
        ['extractor', 'extract', null],
        ['ledger', 'match', null],
        ['ledger', 'draft', null],
      ]);
      expect(saved[0]).toMatchObject({ version: '8', jobId: capture.id });
      // One draft, linked both ways, however often the job was asked for.
      const ready = await captures.get(shopA, capture.id);
      const draft = await invoices.get(shopA, ready!.invoiceId!);
      expect(draft).toMatchObject({ status: 'draft', captureId: capture.id, customer: { name: 'Ravi Kumar' }, lines: [{ qty: 2000, ratePaise: 6000 }] });
      expect(await invoices.get(shopB, ready!.invoiceId!)).toBeNull();
    } finally {
      await worker.close();
      await events.close();
      await reader.close();
      await queue.close();
    }
  });

  it('waits in the queue while every provider is busy, then reads the bill with the AI', async () => {
    const base = queueBase(redisC.getConnectionUrl(), 'captures-ai-test');
    const redis = createRedis(redisC.getConnectionUrl());
    await redis.connect();
    const queue = createCaptureQueue(base);
    const reader = new Queue<CaptureJobData>(QUEUE.capture, base);
    const events = new QueueEvents(QUEUE.capture, base);
    let calls = 0;
    const adapter: ModelAdapter = {
      async call() {
        // Busy for a second on the first call, then a good reply.
        if (++calls === 1) throw new ProviderLimited(1_000);
        const extraction = {
          intent: 'sale',
          language: 'en',
          party: { name: null, confidence: 0.9 },
          items: [{ name: 'Sona Masoori Rice', quantity: 2, unit: 'kg', rate: 50, discount: null, confidence: 0.9 }],
          statedTotal: null,
          notes: null,
        };
        return { text: JSON.stringify(extraction), tokens: 120 };
      },
    };
    const provider = { name: 'groq' as const, model: 'test-model', perMinute: 30, perDay: 100, trainsOnData: false, visionModel: null, adapter };
    const ai: AiSettings = {
      router: createAiRouter({ providers: [provider], quota: createRedisProviderQuota(redis) }),
      speech: createSpeechRouter({ providers: [], quota: createRedisProviderQuota(redis) }),
      usage: createRedisAiUsage(redis),
      enabled: true,
      dailyLimit: 20,
    };
    const worker = new Worker<CaptureJobData>(QUEUE.capture, captureProcessor({ captures, masters, expenses, runs, files: memoryFiles(), accounts, invoices, ai }), base);
    try {
      await Promise.all([events.waitUntilReady(), worker.waitUntilReady()]);
      // Our parser cannot tell whether 100 is the rate or the line amount, so it is not sure.
      const { capture } = await captures.create(shopA, key(), text('2 kg rice 100'));
      await queue.request({ businessId: shopA, captureId: capture.id });
      const job = await reader.getJob(capture.id);
      expect(await job!.waitUntilFinished(events, 15_000)).toEqual({ status: 'ready', sure: true });
      expect(calls).toBe(2);
      expect(await captures.get(shopA, capture.id)).toMatchObject({
        status: 'ready',
        extractedBy: 'ai',
        aiBusyUntil: null,
        extraction: { items: [{ name: 'Sona Masoori Rice', rate: 50 }] },
      });
      const job2 = await reader.getJob(capture.id);
      // Finishing counts one attempt; the wait for quota (moveToDelayed, skipAttempt) counts none, or this would be 2.
      expect(job2!.attemptsMade).toBe(1);
      const saved = await mongoose
        .model('AgentRun')
        .find({ businessId: new Types.ObjectId(shopA), captureId: new Types.ObjectId(capture.id), step: 'readWithAi' })
        .sort({ createdAt: 1, _id: 1 })
        .lean<{ model: string | null; error: string | null }[]>();
      expect(saved.map((r) => [r.model, r.error])).toEqual([
        ['groq:test-model', 'groq: rate limited'],
        [null, null],
        ['groq:test-model', null],
      ]);
    } finally {
      await worker.close();
      await events.close();
      await reader.close();
      await queue.close();
      redis.disconnect();
    }
  });
});
