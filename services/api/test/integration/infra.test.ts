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
import { createSystemQueue, QUEUE, redisConnection } from '../../src/queue/queues.js';
import { createRedis } from '../../src/queue/redis.js';
import { processSystemJob } from '../../src/worker/processors/system.js';
import { fakeAccounts, memoryMasters, memoryInvoices, pdfDeps } from '../fakes.js';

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
      accounts: fakeAccounts(), masters: memoryMasters(), invoices: memoryInvoices(), ...pdfDeps(),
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
    const queue = createSystemQueue(redisUrl);
    const events = new QueueEvents(QUEUE.system, { connection: redisConnection(redisUrl) });
    const worker = new Worker(QUEUE.system, processSystemJob, { connection: redisConnection(redisUrl) });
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
});
