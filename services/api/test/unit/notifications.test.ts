// Telling the owner that reminders are waiting (FR-4.2, D26): the two jobs, and what Firebase is sent.
import type { Message, SendResponse } from 'firebase-admin/messaging';
import { UnrecoverableError, type Job } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import type { BusinessRecord, Language } from '../../src/data/accounts.js';
import type { ReminderBill } from '../../src/data/reminders.js';
import type { SystemJob } from '../../src/queue/queues.js';
import { createFirebasePushSender, type PushMessage, type PushResult } from '../../src/worker/push.js';
import { reminderJobs } from '../../src/worker/processors/reminders.js';
import { systemProcessor } from '../../src/worker/processors/system.js';
import { memoryDevices } from '../fakes.js';

const sendEach = vi.hoisted(() => vi.fn<(messages: Message[]) => Promise<{ responses: SendResponse[] }>>());
vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn(() => ({})), cert: vi.fn(() => ({})) }));
vi.mock('firebase-admin/messaging', () => ({ getMessaging: () => ({ sendEach }) }));

const business: BusinessRecord = {
  id: 'b1',
  name: 'Lakshmi Kirana',
  address: { line1: '1 Road', city: 'Hyderabad', pincode: '500001' },
  stateCode: '36',
  gstType: 'regular',
  gstin: null,
  billPhone: null,
  billLine: null,
  invoicePrefix: 'INV',
  language: 'te',
  reminderDefaults: { enabled: true, daysFromDue: [-1, 0, 3, 7] },
  monthStartDay: 1, keepBills: 'eight_years', keepBillsYears: null,
  billStyle: { layout: 'plain', color: 'black', font: 'sans', heading: null },
};
let bills = 0;
const bill = (over: Partial<ReminderBill> = {}): ReminderBill => ({
  id: `i${++bills}`,
  status: 'issued',
  number: 'INV/2026-27/0001',
  invoiceDate: '2026-12-11',
  dueDate: '2026-12-18',
  language: 'en',
  totalPaise: 6100,
  paidPaise: 0,
  own: null,
  customer: { name: 'Ravi', whatsapp: null, language: 'en', remindersOff: false },
  records: [],
  ...over,
});

async function setup(unpaid: ReminderBill[], { now = '2026-12-18T03:30:00Z', devices = ['en'] as Language[] } = {}) {
  const store = memoryDevices();
  for (const [i, language] of devices.entries()) await store.save('b1', { installationId: `device-${i}`, language });
  const sent: PushMessage[][] = [];
  const results: PushResult[] = [];
  const queued: [string[], string][] = [];
  const jobs = reminderJobs({
    accounts: { getBusiness: async (id) => (id === 'b1' ? business : null) },
    devices: store,
    reminders: { unpaidBills: async () => unpaid },
    queue: { notify: async (ids, date) => void queued.push([ids, date]) },
    push: {
      async send(messages) {
        sent.push(messages);
        return messages.map((_, i) => results[i] ?? 'sent');
      },
    },
    now: () => new Date(now),
  });
  return { jobs, store, sent, results, queued };
}

describe('the morning sweep', () => {
  it('asks for one notification per business with a device', async () => {
    const { jobs, store, queued } = await setup([], { devices: ['en', 'hi'] });
    await store.save('b2', { installationId: 'device-9', language: 'te' });
    expect(await jobs.sweep()).toEqual({ businesses: 2 });
    expect(queued).toEqual([[['b1', 'b2'], '2026-12-18']]);
  });

  it('is skipped when it runs too late to send anything', async () => {
    const { jobs, queued } = await setup([], { now: '2026-12-18T15:00:00Z' });
    expect(await jobs.sweep()).toEqual({ skipped: 'quiet_hours' });
    expect(queued).toEqual([]);
    expect(await jobs.notify({ businessId: 'b1' })).toEqual({ skipped: 'quiet_hours' });
  });
});

describe("the owner's notification", () => {
  it('counts every waiting reminder, in the language of each device, and names nobody', async () => {
    const { jobs, sent } = await setup([bill(), bill({ dueDate: '2026-12-12' }), bill({ dueDate: '2026-12-30' })], {
      devices: ['en', 'te'],
    });
    expect(await jobs.notify({ businessId: 'b1' })).toEqual({ sent: 2 });
    expect(sent[0]?.map((m) => m.title)).toEqual(['Reminders to send: 2', 'పంపాల్సిన రిమైండర్లు: 2']);
    expect(sent[0]?.[0]).toEqual({
      installationId: 'device-0',
      title: 'Reminders to send: 2',
      body: 'Tap to ask for payment on WhatsApp.',
      path: '/app/invoices/reminders',
    });
    expect(JSON.stringify(sent)).not.toMatch(/Ravi|Lakshmi|61/);
  });

  it('stays quiet on a day with nothing new, though old ones wait', async () => {
    const { jobs, sent } = await setup([bill()], { now: '2026-12-19T03:30:00Z' });
    expect(await jobs.notify({ businessId: 'b1' })).toEqual({ skipped: 'nothing_new' });
    expect(sent).toEqual([]);
  });

  it('is not sent for what was sent or turned off, nor for a business that is gone or has no device', async () => {
    const at = new Date();
    const done = bill({ records: [{ daysFromDue: 0, status: 'sent', at }] });
    const off = bill({ own: { enabled: false, daysFromDue: [0] } });
    const { jobs } = await setup([done, off]);
    expect(await jobs.notify({ businessId: 'b1' })).toEqual({ skipped: 'nothing_new' });
    expect(await jobs.notify({ businessId: 'b7' })).toEqual({ skipped: 'no_business' });
    const none = await setup([bill()], { devices: [] });
    expect(await none.jobs.notify({ businessId: 'b1' })).toEqual({ skipped: 'no_device' });
  });

  it('forgets a device that is gone, and tries again only when nobody was told', async () => {
    const { jobs, store, results } = await setup([bill()], { devices: ['en', 'en', 'en'] });
    results.push('gone', 'failed', 'sent');
    expect(await jobs.notify({ businessId: 'b1' })).toEqual({ sent: 1 });
    expect(store.rows.map((r) => r.installationId)).toEqual(['device-1', 'device-2']);
    results.splice(0, 3, 'failed', 'failed');
    await expect(jobs.notify({ businessId: 'b1' })).rejects.toThrow('no device could be notified');
    results.splice(0, 2, 'gone', 'gone');
    expect(await jobs.notify({ businessId: 'b1' })).toEqual({ sent: 0 });
    expect(store.rows).toEqual([]);
  });
});

describe('the Firebase sender', () => {
  it('sends to the installation ID, with the page to open and an end at 8 pm, and reads the answers', async () => {
    const error = (code: string) => ({ code, message: '', toJSON: () => ({}) }) as unknown as SendResponse['error'];
    const no = (code: string) => ({ success: false, error: error(code) }) as SendResponse;
    sendEach.mockResolvedValue({
      responses: [
        { success: true, messageId: 'm1' },
        no('messaging/installation-id-not-registered'),
        no('messaging/server-unavailable'),
      ],
    });
    const failed: string[] = [];
    const sender = createFirebasePushSender('demo', 'key.json', (code) => failed.push(code));
    const message = { installationId: 'device-0', title: 'T', body: 'B', path: '/app/invoices/reminders' };
    expect(await sender.send([message, message, message])).toEqual(['sent', 'gone', 'failed']);
    expect(failed).toEqual(['messaging/server-unavailable']);
    expect(sendEach.mock.calls[0]?.[0]?.[0]).toEqual({
      fid: 'device-0',
      notification: { title: 'T', body: 'B' },
      data: { path: '/app/invoices/reminders' },
      webpush: { headers: { TTL: '39600' } },
    });
  });
});

describe('system jobs', () => {
  const job = (name: string, data: object) => ({ name, data }) as Job<SystemJob['data'], unknown, string>;

  it('answers a ping, passes reminder jobs on, and refuses an unknown job', async () => {
    const { jobs } = await setup([bill()]);
    const run = systemProcessor(jobs);
    expect(await run(job('ping', { sentAt: 'x' }))).toMatchObject({ pong: true, sentAt: 'x' });
    expect(await run(job('reminders.sweep', {}))).toEqual({ businesses: 1 });
    expect(await run(job('reminders.notify', { businessId: 'b1' }))).toEqual({ sent: 1 });
    await expect(run(job('reminders.notify', {}))).rejects.toThrow();
    await expect(run(job('other', {}))).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it('does nothing while notifications are not set up', async () => {
    expect(await systemProcessor(null)(job('reminders.sweep', {}))).toEqual({ skipped: 'not_set_up' });
  });
});
