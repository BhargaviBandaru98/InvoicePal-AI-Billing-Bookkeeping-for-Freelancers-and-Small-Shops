// The staff store on a real MongoDB (D23): tries of every business, newest first, filtered by failed, slow and
// business name, and one run opened with only its own business's tries.
import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BusinessModel } from '../../src/data/accounts.js';
import { createMongoAgentRunStore, type AgentRunInput } from '../../src/data/agent-runs.js';
import { createMongoCaptureStore } from '../../src/data/captures.js';
import { connectMongo, disconnectMongo } from '../../src/data/mongo.js';
import { createMongoStaffStore } from '../../src/data/staff.js';

let mongo: StartedMongoDBContainer;
const shops = { lakshmi: '', ravi: '' };
const captureIds = { lakshmi: '', ravi: '' };

const runs = createMongoAgentRunStore();
const captures = createMongoCaptureStore();
const staff = createMongoStaffStore();
const page = { limit: 50, offset: 0 };
const steps = (list: { step: string }[]) => list.map((r) => r.step);

beforeAll(async () => {
  mongo = await new MongoDBContainer('mongo:8').start();
  await connectMongo(`${mongo.getConnectionString()}/invoicepal_staff?directConnection=true`);
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));

  for (const [key, name] of [['lakshmi', 'Lakshmi (Kirana)'], ['ravi', 'Ravi Stores']] as const) {
    const shop = await BusinessModel.create({
      ownerId: new Types.ObjectId(),
      name,
      address: { line1: '1 Main Road', city: 'Hyderabad', pincode: '500001' },
      stateCode: '36',
      gstType: 'unregistered',
      gstin: null,
      invoicePrefix: 'INV',
      language: 'en',
      reminderDefaults: { enabled: true, daysFromDue: [-1, 0, 3, 7] },
    });
    shops[key] = shop._id.toString();
    const { capture } = await captures.create(shops[key], `staff-capture-${key}`, { kind: 'text', intent: 'sale', text: `bill of ${key}` });
    captureIds[key] = capture.id;
  }
  const record = async (key: keyof typeof shops, over: Partial<AgentRunInput>) => {
    await runs.record(shops[key], {
      agent: 'extractor',
      version: '3',
      step: 'extract',
      captureId: captureIds[key],
      jobId: captureIds[key],
      model: null,
      promptVersion: null,
      output: { sure: true },
      tokens: null,
      costPaise: 0,
      durationMs: 5,
      error: null,
      ...over,
    });
    await new Promise((resolve) => setTimeout(resolve, 5)); // createdAt has millisecond steps
  };
  await record('lakshmi', { step: 'one' });
  await record('ravi', { step: 'two', durationMs: 10_000 });
  await record('lakshmi', { step: 'three', error: 'timed out', output: null });
});

afterAll(async () => {
  await disconnectMongo();
  await mongo?.stop();
});

describe('staff store', () => {
  it('lists every business newest first with its name, without outputs, in pages', async () => {
    const first = await staff.listRuns({ show: 'all', limit: 2, offset: 0 });
    expect(steps(first.data)).toEqual(['three', 'two']);
    expect(first.data.map((r) => r.businessName)).toEqual(['Lakshmi (Kirana)', 'Ravi Stores']);
    expect(first.data[0]).not.toHaveProperty('output');
    expect(first.nextOffset).toBe(2);
    const next = await staff.listRuns({ show: 'all', limit: 2, offset: 2 });
    expect(steps(next.data)).toEqual(['one']);
    expect(next.nextOffset).toBeNull();
  });

  it('filters by failed, slow and part of the business name, taken as plain text', async () => {
    expect(steps((await staff.listRuns({ show: 'failed', ...page })).data)).toEqual(['three']);
    expect(steps((await staff.listRuns({ show: 'slow', ...page })).data)).toEqual(['two']);
    expect(steps((await staff.listRuns({ show: 'all', q: 'mi (k', ...page })).data)).toEqual(['three', 'one']);
    expect((await staff.listRuns({ show: 'all', q: '.*', ...page })).data).toEqual([]);
  });

  it('opens a run with its capture and only its own tries, oldest first', async () => {
    const [newest] = (await staff.listRuns({ show: 'failed', ...page })).data;
    const run = await staff.openRun(newest!.id);
    expect(run!.capture).toMatchObject({ id: captureIds.lakshmi, input: 'bill of lakshmi', status: 'queued' });
    expect(steps(run!.runs)).toEqual(['one', 'three']);
    expect(run!.runs.map((r) => r.output)).toEqual([{ sure: true }, null]);
    expect(await staff.openRun(new Types.ObjectId().toString())).toBeNull();
  });
});
