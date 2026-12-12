// Runs against real MongoDB (as a replica set) and Redis in Docker containers.
import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { QueueEvents, Worker } from 'bullmq';
import mongoose from 'mongoose';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMongo, disconnectMongo, pingMongo } from '../../src/data/mongo.js';
import { createApp } from '../../src/http/app.js';
import { createReminderQueue, createSystemQueue, QUEUE, queueBase } from '../../src/queue/queues.js';
import { createRedis } from '../../src/queue/redis.js';
import { systemProcessor } from '../../src/worker/processors/system.js';
import { fakeAccounts, memoryStores, pdfDeps } from '../fakes.js';

let mongo: StartedMongoDBContainer;
let redisC: StartedRedisContainer;
let redisUrl: string;

beforeAll(async () => {
  [mongo, redisC] = await Promise.all([
    new MongoDBContainer('mongo:8').start(),
    new RedisContainer('redis:8-alpine').start(),
  ]);
  redisUrl = redisC.getConnectionUrl();
  await connectMongo(`${mongo.getConnectionString()}/invoicepal_test?directConnection=true`);
});

afterAll(async () => {
  await disconnectMongo();
  await Promise.all([mongo?.stop(), redisC?.stop()]);
});

describe('infrastructure', () => {
  it('reports ready with real MongoDB and Redis', async () => {
    const redis = createRedis(redisUrl);
    await redis.connect();
    const app = createApp({
      accounts: fakeAccounts(),
      ...memoryStores(),
      ...pdfDeps(),
      logger: pino({ level: 'silent' }),
      version: 'test',
      checks: [
        { name: 'mongo', check: pingMongo },
        { name: 'redis', check: async () => void (await redis.ping()) },
      ],
    });
    const res = await request(app).get('/v1/ready');
    await redis.quit();
    expect(res.status).toBe(200);
    expect(res.body.checks).toEqual({ mongo: 'up', redis: 'up' });
  });

  it('supports multi-document transactions (needed for invoice numbering)', async () => {
    const Counter = mongoose.model('TxCounter', new mongoose.Schema({ key: String, value: Number }));
    await Counter.create({ key: 'inv', value: 0 });
    await mongoose.connection.transaction(async (session) => {
      await Counter.updateOne({ key: 'inv' }, { $inc: { value: 1 } }, { session });
    });
    expect((await Counter.findOne({ key: 'inv' }))?.value).toBe(1);
  });

  it('runs a job from the queue on the worker', async () => {
    const base = queueBase(redisUrl, 'bull');
    const queue = createSystemQueue(base);
    const events = new QueueEvents(QUEUE.system, base);
    const worker = new Worker(QUEUE.system, systemProcessor(null), base);
    try {
      await Promise.all([events.waitUntilReady(), worker.waitUntilReady()]);
      const job = await queue.add('ping', { sentAt: '2026-12-10T00:00:00.000Z' });
      const result = await job.waitUntilFinished(events, 15_000);
      expect(result).toMatchObject({ pong: true, sentAt: '2026-12-10T00:00:00.000Z' });
    } finally {
      await worker.close();
      await events.close();
      await queue.close();
    }
  });

  it('plans the 9 am sweep once, and one notification per shop and day (D26)', async () => {
    const queue = createSystemQueue(queueBase(redisUrl, 'reminders'));
    const reminders = createReminderQueue(queue);
    try {
      await reminders.scheduleSweep();
      await reminders.scheduleSweep(); // Every start of the worker does this.
      const [sweep, ...others] = await queue.getJobSchedulers();
      expect(others).toEqual([]);
      expect(sweep?.name).toBe('reminders.sweep');
      expect(new Date(sweep?.next ?? 0).toISOString()).toMatch(/T03:30:00\.000Z$/); // 9 am in India

      await reminders.notify(['b1', 'b2'], '2026-12-18');
      await reminders.notify(['b1'], '2026-12-18');
      const waiting = await queue.getWaiting();
      expect(waiting.map((job) => job.data).toSorted((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))).toEqual(
        [{ businessId: 'b1' }, { businessId: 'b2' }],
      );
      await reminders.notify([], '2026-12-18');
    } finally {
      await queue.close();
    }
  });
});
