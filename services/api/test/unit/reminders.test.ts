import { pino } from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import {
  DEFAULT_REMINDER_DAYS,
  isReminderTime,
  planReminders,
  type ReminderInput,
} from '../../src/domain/reminders.js';
import { createApp } from '../../src/http/app.js';
import { businessRecord, fakeAccounts, memoryDevices, memoryStores, pdfDeps, validSetup } from '../fakes.js';

const shop = { enabled: true, daysFromDue: [...DEFAULT_REMINDER_DAYS] };
const at = new Date('2026-12-18T05:00:00Z');
const bill = (over: Partial<ReminderInput> = {}): ReminderInput => ({
  status: 'issued',
  invoiceDate: '2026-12-11',
  dueDate: '2026-12-18',
  customer: { remindersOff: false },
  own: null,
  records: [],
  ...over,
});
const statuses = (input: ReminderInput, today: string, schedule = shop) =>
  planReminders(input, schedule, today).reminders.map((r) => `${r.date.slice(8)} ${r.status}`);

describe('planReminders (FR-4.1, D25)', () => {
  it('plans 1 day before, on the day, 3 and 7 days after', () => {
    expect(statuses(bill(), '2026-12-11')).toEqual(['17 scheduled', '18 scheduled', '21 scheduled', '25 scheduled']);
  });

  it('offers only the latest day that has come; earlier ones are missed', () => {
    expect(statuses(bill(), '2026-12-17')).toEqual(['17 due', '18 scheduled', '21 scheduled', '25 scheduled']);
    expect(statuses(bill(), '2026-12-20')).toEqual(['17 missed', '18 due', '21 scheduled', '25 scheduled']);
    expect(statuses(bill(), '2027-02-01')).toEqual(['17 missed', '18 missed', '21 missed', '25 due']);
  });

  it('offers nothing more until the next day comes once one is sent or skipped', () => {
    const sent = bill({ records: [{ daysFromDue: 0, status: 'sent', at }] });
    expect(statuses(sent, '2026-12-20')).toEqual(['17 missed', '18 sent', '21 scheduled', '25 scheduled']);
    expect(statuses(sent, '2026-12-21')).toEqual(['17 missed', '18 sent', '21 due', '25 scheduled']);
  });

  it("leaves out days on or before the bill's own date", () => {
    expect(statuses(bill({ dueDate: '2026-12-11' }), '2026-12-11')).toEqual(['14 scheduled', '18 scheduled']);
    expect(statuses(bill({ dueDate: '2026-12-12' }), '2026-12-11')).toEqual([
      '12 scheduled',
      '15 scheduled',
      '19 scheduled',
    ]);
  });

  it('plans none and says why, but keeps what was sent', () => {
    const records = [{ daysFromDue: -1, status: 'sent' as const, at }];
    const off = { enabled: false, daysFromDue: [0] };
    const reason = (over: Partial<ReminderInput>, schedule = shop) => {
      const plan = planReminders(bill({ records, ...over }), schedule, '2026-12-20');
      expect(plan.reminders.map((r) => r.status).filter((s) => s !== 'sent' && plan.offReason !== null)).toEqual([]);
      expect(plan.reminders[0]).toMatchObject({ daysFromDue: -1, status: 'sent', recordedAt: at });
      return plan.offReason;
    };
    expect(reason({ status: 'paid' })).toBe('paid');
    expect(reason({ status: 'cancelled' })).toBe('cancelled');
    expect(reason({ customer: null })).toBe('no_customer');
    expect(reason({ customer: { remindersOff: true } })).toBe('customer_off');
    expect(reason({ own: off })).toBe('bill_off');
    expect(reason({}, off)).toBe('shop_off');
    expect(reason({ status: 'partially_paid' })).toBeNull();
  });

  it("uses the bill's own days over the shop's, even when the shop's are off; the customer's wish wins", () => {
    const own = { enabled: true, daysFromDue: [2] };
    expect(statuses(bill({ own }), '2026-12-11', { ...shop, enabled: false })).toEqual(['20 scheduled']);
    expect(planReminders(bill({ own, customer: { remindersOff: true } }), shop, '2026-12-11').offReason).toBe(
      'customer_off',
    );
  });
});

describe('isReminderTime (FR-4.3)', () => {
  it('is 9 am until 8 pm in India', () => {
    expect(isReminderTime(new Date('2026-12-18T03:29:59Z'))).toBe(false); // 8:59:59
    expect(isReminderTime(new Date('2026-12-18T03:30:00Z'))).toBe(true); // 9:00
    expect(isReminderTime(new Date('2026-12-18T14:29:59Z'))).toBe(true); // 19:59:59
    expect(isReminderTime(new Date('2026-12-18T14:30:00Z'))).toBe(false); // 20:00
    expect(isReminderTime(new Date('2026-12-18T20:00:00Z'))).toBe(false); // 1:30
  });
});

describe('reminder routes', () => {
  const as = (uid: string) => ({ Authorization: `Bearer valid:${uid}` });
  let app: Express;
  let devices: ReturnType<typeof memoryDevices>;
  let now: Date;
  let keys = 0;
  let customerId: string;

  beforeEach(async () => {
    now = new Date('2026-12-11T05:00:00Z');
    devices = memoryDevices();
    app = createApp({
      logger: pino({ level: 'silent' }),
      version: 'test',
      checks: [],
      accounts: fakeAccounts(),
      ...memoryStores(() => now),
      devices,
      ...pdfDeps(),
      now: () => now,
    });
    await request(app).post('/v1/business').set(as('a')).send(validSetup());
    await request(app).post('/v1/business').set(as('b')).send(validSetup());
    customerId = await addCustomer({ name: 'Ravi', stateCode: '36', whatsapp: '9123456789', language: 'en' });
  });

  const addCustomer = async (body: object) =>
    ((await request(app).post('/v1/customers').set(as('a')).send({ whatsapp: '9000000001', ...body })).body as { id: string }).id;
  const key = () => `reminder-key-${String(++keys).padStart(8, '0')}`;

  /** A Rs 236 bill of 11 Dec, due on 18 Dec. */
  async function issue(over: object = {}): Promise<string> {
    const line = {
      itemId: null,
      name: 'Rice',
      hsnSac: '1006',
      unit: 'KGS',
      qty: 2000,
      ratePaise: 10000,
      rateIncludesTax: false,
      gstRate: 1800,
      discount: null,
    };
    const made = await request(app)
      .post('/v1/invoices')
      .set(as('a'))
      .set('Idempotency-Key', key())
      .send({ customerId, dueDate: '2026-12-18', notes: null, lines: [line], ...over });
    expect(made.status).toBe(201);
    // A walk-in bill is paid now (D40).
    const paidNow = (over as { customerId?: string | null }).customerId === null ? { paidNow: { mode: 'cash' } } : {};
    expect((await request(app).post(`/v1/invoices/${made.body.id}/issue`).set(as('a')).send(paidNow)).status).toBe(200);
    return made.body.id as string;
  }
  const pay = (invoiceId: string, amountPaise: number) =>
    request(app)
      .post('/v1/payments')
      .set(as('a'))
      .set('Idempotency-Key', key())
      .send({ customerId: null, invoiceId, kind: 'payment', amountPaise, date: '2026-12-11', mode: 'cash', note: null });
  const due = (uid = 'a') => request(app).get('/v1/reminders').set(as(uid));
  const ofBill = (id: string, uid = 'a') => request(app).get(`/v1/invoices/${id}/reminders`).set(as(uid));
  const change = (id: string, own: unknown, uid = 'a') =>
    request(app).put(`/v1/invoices/${id}/reminders`).set(as(uid)).send({ own });
  const act = (id: string, daysFromDue: number, status: string, uid = 'a') =>
    request(app).post(`/v1/invoices/${id}/reminders`).set(as(uid)).send({ daysFromDue, status });
  const states = (body: { reminders: { status: string }[] }) => body.reminders.map((r) => r.status);

  it('lists what is due with the message, the amount left and a link to the customer', async () => {
    const id = await issue();
    await pay(id, 3600);
    expect((await due()).body).toEqual({ total: 0, data: [] });

    now = new Date('2026-12-17T05:00:00Z');
    const res = await due();
    expect(res.body.total).toBe(1);
    const [row] = res.body.data;
    expect(row).toMatchObject({
      invoiceId: id,
      invoiceNumber: 'INV/2026-27/0001',
      customerName: 'Ravi',
      dueDate: '2026-12-18',
      daysFromDue: -1,
      amountPaise: 20000,
      hasWhatsapp: true,
    });
    expect(row.message).toMatch(
      /^Lakshmi Kirana: a reminder that ₹200\.00 on bill INV\/2026-27\/0001 is due on 18-12-2026\. View the bill: https:\/\/bills\.test\/i\/[\w-]{32}$/,
    );
    expect(row.whatsappUrl).toBe(`https://wa.me/919123456789?text=${encodeURIComponent(row.message)}`);
  });

  it("words it for today and for late, in the customer's language now", async () => {
    await issue();
    now = new Date('2026-12-18T05:00:00Z');
    expect((await due()).body.data[0].message).toContain('is due today');
    now = new Date('2026-12-21T05:00:00Z');
    expect((await due()).body.data[0].message).toContain('was due on 18-12-2026 and is still unpaid');

    await request(app).put(`/v1/customers/${customerId}`).set(as('a')).send({
      name: 'Ravi',
      whatsapp: null,
      gstin: null,
      stateCode: '36',
      address: null,
      language: 'te',
      remindersOff: false,
      archived: false,
    });
    const [row] = (await due()).body.data;
    expect(row.message).toContain('దయచేసి');
    expect(row.message).toMatch(/\?lang=te$/); // The bill itself was issued in English.
    expect(row.hasWhatsapp).toBe(false);
    expect(row.whatsappUrl).toMatch(/^https:\/\/wa\.me\/\?text=/);
  });

  it('records a reminder once: the first answer stands', async () => {
    const id = await issue();
    now = new Date('2026-12-18T05:00:00Z');
    const sent = await act(id, 0, 'sent');
    expect(sent.status).toBe(200);
    expect(states(sent.body)).toEqual(['missed', 'sent', 'scheduled', 'scheduled']);
    expect(sent.body.reminders[1].recordedAt).toBe(now.toISOString());
    expect((await due()).body.total).toBe(0);

    const again = await act(id, 0, 'skipped');
    expect(again.status).toBe(200);
    expect(states(again.body)).toEqual(['missed', 'sent', 'scheduled', 'scheduled']);
  });

  it('refuses a reminder that is not due, and sending at night; skipping is always allowed', async () => {
    const id = await issue();
    expect((await act(id, 0, 'sent')).body.error.code).toBe('invalid_state');
    now = new Date('2026-12-17T15:00:00Z'); // 8:30 pm
    const night = await act(id, -1, 'sent');
    expect(night.status).toBe(409);
    expect(night.body.error.code).toBe('quiet_hours');
    expect(states((await act(id, -1, 'skipped')).body)[0]).toBe('skipped');
    expect((await act(id, 0.5, 'sent')).status).toBe(400);
    expect((await act(id, -1, 'due')).status).toBe(400);
  });

  it('stops on full payment and comes back if the payment is voided (FR-4.4)', async () => {
    const id = await issue();
    now = new Date('2026-12-18T05:00:00Z');
    const paid = await pay(id, 23600);
    expect((await due()).body.total).toBe(0);
    expect((await ofBill(id)).body).toEqual({ offReason: 'paid', own: null, reminders: [] });
    await request(app).post(`/v1/ledger/${paid.body.id}/void`).set(as('a')).send({ reason: 'Wrong bill' });
    expect((await due()).body.total).toBe(1);
  });

  it('follows the customer, the bill and the shop', async () => {
    const id = await issue();
    now = new Date('2026-12-18T05:00:00Z');

    const own = await change(id, { enabled: true, daysFromDue: [5, 2] });
    expect(own.body).toMatchObject({ offReason: null, own: { enabled: true, daysFromDue: [2, 5] } });
    expect(states(own.body)).toEqual(['scheduled', 'scheduled']);
    expect((await change(id, { enabled: false, daysFromDue: [2] })).body.offReason).toBe('bill_off');
    expect((await change(id, null)).body).toMatchObject({ offReason: null, own: null });

    const shopOff = businessRecord({ reminderDefaults: { enabled: false, daysFromDue: [0] } });
    expect((await request(app).put('/v1/business').set(as('a')).send(shopOff)).status).toBe(200);
    expect((await ofBill(id)).body.offReason).toBe('shop_off');
    expect((await due()).body.total).toBe(0);
  });

  it('never reminds a customer who asked not to be, nor a walk-in', async () => {
    const quiet = await addCustomer({ name: 'Sita', stateCode: '36', remindersOff: true });
    const hers = await issue({ customerId: quiet });
    const walkIn = await issue({ customerId: null });
    now = new Date('2026-12-18T05:00:00Z');
    expect((await due()).body.total).toBe(0);
    expect((await ofBill(hers)).body.offReason).toBe('customer_off');
    // A walk-in bill is paid when issued (D40), so it has nothing to remind.
    expect((await ofBill(walkIn)).body.offReason).toBe('paid');
    expect((await change(walkIn, null)).body.error.code).toBe('invalid_state');
  });

  it('checks the schedule', async () => {
    const id = await issue();
    for (const daysFromDue of [[], [1, 1], [-31], [61], [0.5], Array.from({ length: 11 }, (_, i) => i)]) {
      expect((await change(id, { enabled: true, daysFromDue })).status).toBe(400);
    }
    expect((await change(id, undefined)).status).toBe(400);
  });

  it('saves a device to notify, once, for the last shop that asked (D26)', async () => {
    const installationId = 'fQ1x-device_0123456789';
    const save = (uid: string, body: object) => request(app).post('/v1/devices').set(as(uid)).send(body);
    expect((await save('a', { installationId, language: 'te' })).status).toBe(204);
    expect((await save('a', { installationId, language: 'hi' })).status).toBe(204);
    expect(devices.rows).toEqual([{ businessId: expect.any(String), installationId, language: 'hi' }]);
    const shop = devices.rows[0]?.businessId;
    await save('b', { installationId, language: 'en' });
    expect(devices.rows).toHaveLength(1);
    expect(devices.rows[0]?.businessId).not.toBe(shop);

    expect((await save('a', { installationId: 'no spaces here', language: 'en' })).status).toBe(400);
    expect((await save('a', { installationId, language: 'fr' })).status).toBe(400);
    expect((await save('new', { installationId, language: 'en' })).body.error.code).toBe('setup_required');
    expect((await request(app).post('/v1/devices').send({ installationId, language: 'en' })).status).toBe(401);
  });

  it("never shows or changes another shop's bill", async () => {
    const id = await issue();
    now = new Date('2026-12-18T05:00:00Z');
    expect((await due('b')).body.total).toBe(0);
    expect((await ofBill(id, 'b')).status).toBe(404);
    expect((await change(id, null, 'b')).status).toBe(404);
    expect((await act(id, 0, 'sent', 'b')).status).toBe(404);
    expect((await due()).body.total).toBe(1);
  });
});
