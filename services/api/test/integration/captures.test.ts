// The real MongoDB capture and agent-run stores and the real capture queue (D18): a repeated key makes one
// capture, every query is limited to one business, a capture never goes back from ready or failed, and the job
// reads a capture end to end on a real worker, with the capture's ID as the job ID.
import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { Queue, QueueEvents, Worker } from 'bullmq';
import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMongoAgentRunStore } from '../../src/data/agent-runs.js';
import { createMongoCaptureStore } from '../../src/data/captures.js';
import { createMongoMasterStore } from '../../src/data/masters.js';
import { connectMongo, disconnectMongo } from '../../src/data/mongo.js';
import { createCaptureQueue, QUEUE, queueBase, type CaptureJobData } from '../../src/queue/queues.js';
import { captureProcessor } from '../../src/worker/processors/capture.js';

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
const runs = createMongoAgentRunStore();
let keys = 0;
const key = () => `capture-key-${String(++keys).padStart(8, '0')}`;
const text = (t: string) => ({ kind: 'text' as const, intent: 'sale' as const, text: t });

describe('MongoDB capture store', () => {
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
    expect(await captures.saveExtraction(shopA, capture.id, extraction, true)).toBe(true);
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

describe('the capture job on a real worker', () => {
  it('reads a capture once, with its ID as the job ID, and saves the agent run', async () => {
    const base = queueBase(redisC.getConnectionUrl(), 'captures-test');
    const queue = createCaptureQueue(base);
    const reader = new Queue<CaptureJobData>(QUEUE.capture, base);
    const events = new QueueEvents(QUEUE.capture, base);
    const worker = new Worker<CaptureJobData>(QUEUE.capture, captureProcessor({ captures, masters, runs }), base);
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
        .lean();
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({ agent: 'extractor', version: '1', step: 'extract', jobId: capture.id, error: null });
    } finally {
      await worker.close();
      await events.close();
      await reader.close();
      await queue.close();
    }
  });
});
