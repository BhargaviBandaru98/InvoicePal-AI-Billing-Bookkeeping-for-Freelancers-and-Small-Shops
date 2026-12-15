import type { Express } from 'express';
import { pino } from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { factsOf, fillText } from '../../src/agents/insights/explain.js';
import { createAiRouter } from '../../src/ai/router.js';
import type { ModelCall } from '../../src/ai/model.js';
import type { Provider } from '../../src/ai/providers.js';
import type { ExpenseTotals } from '../../src/domain/expenses.js';
import { mondayOf, monthBefore, monthFigures, monthOfDay, periodOf, topSellers, type MonthFigures } from '../../src/domain/reports.js';
import { createApp } from '../../src/http/app.js';
import { monthName, periodName, wholeRupees } from '../../src/render/format.js';
import { makeReportPdf, writeExplanation } from '../../src/worker/processors/reports.js';
import { businessRecord, fakeAccounts, memoryProviderQuota, memoryRuns, memoryStores, pdfDeps, testGstin, validSetup } from '../fakes.js';

// The monthly summary, its text and export, and the top sellers (F7, FR-9.3, D33).

const sales = { billCount: 3, taxablePaise: 100_000, cgstPaise: 2_500, sgstPaise: 2_500, igstPaise: 1_800 };
const spent: ExpenseTotals = {
  totalPaise: 41_800,
  gstPaise: 1_800,
  categories: [
    { category: 'stock_purchase', ownCategory: null, amountPaise: 31_800, count: 2 },
    { category: 'other', ownCategory: 'Puja', amountPaise: 10_000, count: 1 },
  ],
};
const nothing: ExpenseTotals = { totalPaise: 0, gstPaise: 0, categories: [] };

describe('the figures of a month', () => {
  it('takes expenses off sales, both before GST; GST paid is a cost for a shop that charges none', () => {
    const regular = monthFigures(sales, spent, true);
    expect(regular).toMatchObject({ gstIsCost: false, profitPaise: 60_000 });
    expect(regular.sales.gstPaise).toBe(6_800);
    expect(regular.expenses.countedPaise).toBe(40_000);
    expect(monthFigures(sales, spent, false)).toMatchObject({ gstIsCost: true, profitPaise: 58_200 });
    expect(monthFigures({ ...sales, taxablePaise: 10_000 }, spent, true).profitPaise).toBe(-30_000);
  });

  it('finds the month before and the Monday of a week, across a year', () => {
    expect([monthBefore('2026-01'), monthBefore('2026-12')]).toEqual(['2025-12', '2026-11']);
    expect(['2026-12-07', '2026-12-12', '2026-12-13', '2026-12-14', '2027-01-01'].map(mondayOf)).toEqual([
      '2026-12-07',
      '2026-12-07',
      '2026-12-07',
      '2026-12-14',
      '2026-12-28',
    ]);
  });

  it("finds the days of a shop's month that starts on another day (D34)", () => {
    expect(periodOf('2026-02', 1)).toEqual({ month: '2026-02', from: '2026-02-01', to: '2026-02-28' });
    expect(periodOf('2026-12', 15)).toEqual({ month: '2026-12', from: '2026-12-15', to: '2027-01-14' });
    expect(periodOf('2028-02', 28)).toEqual({ month: '2028-02', from: '2028-02-28', to: '2028-03-27' });
    expect([monthOfDay('2026-12-14', 15), monthOfDay('2026-12-15', 15), monthOfDay('2027-01-01', 2)]).toEqual([
      '2026-11',
      '2026-12',
      '2026-12',
    ]);
    expect(periodName(periodOf('2026-11', 1), 'en')).toBe('November 2026');
    expect(periodName(periodOf('2026-11', 15), 'en')).toBe('15 November 2026 – 14 December 2026');
  });

  it('names the five sold most by quantity and by money', () => {
    const item = (name: string, qty: number, revenuePaise: number) => ({ name, unit: 'KGS', qty, revenuePaise });
    const sold = [item('A', 1, 60), item('B', 2, 50), item('C', 3, 40), item('D', 4, 30), item('E', 5, 20), item('F', 5, 10)];
    const top = topSellers(sold);
    expect(top.byRevenue.map((s) => s.name).join('')).toBe('ABCDE');
    expect(top.byQuantity.map((s) => s.name).join('')).toBe('EFDCB');
  });

  it('writes months and whole rupees in each language with the digits 0 to 9', () => {
    expect(monthName('2026-11', 'en')).toBe('November 2026');
    expect(monthName('2026-11', 'hi')).toMatch(/2026/);
    expect(monthName('2026-11', 'te')).toMatch(/[\u0C00-\u0C7F]+ 2026/);
    expect([wholeRupees(12_345_678), wholeRupees(49), wholeRupees(50)]).toEqual(['₹1,23,457', '₹0', '₹1']);
  });
});

describe('the text about a month', () => {
  const figures = monthFigures(sales, spent, true);
  const before = monthFigures({ ...sales, taxablePaise: 80_000 }, { ...spent, totalPaise: 81_800 }, true);
  const facts = (over: Partial<Parameters<typeof factsOf>[0]> = {}) =>
    factsOf(
      { period: periodOf('2026-11', 1), over: true, figures, before: { period: periodOf('2026-10', 1), figures: before }, ...over },
      'en',
    );

  it('gives the model facts with placeholders and no amount', () => {
    const { facts: lines, values } = facts();
    expect(lines.join('\n')).not.toMatch(/\d|₹|Puja|Stock/);
    expect(lines).toContain('Sales were {sales}, {salesChange} higher than in {monthBefore}.');
    expect(lines).toContain('Expenses were {expenses}, {expensesChange} lower than in {monthBefore}.');
    expect(values).toEqual({
      month: 'November 2026',
      monthBefore: 'October 2026',
      sales: '₹1,000',
      salesChange: '25%',
      expenses: '₹400',
      expensesChange: '50%',
      topExpense: 'Stock purchase',
      profit: '₹600',
      gst: '₹68',
    });
  });

  it('compares nothing for a month that is not over or has none before it, and says a loss is a loss', () => {
    const running = facts({ over: false, before: null });
    expect(running.facts[0]).toContain('so far');
    expect(running.facts.join(' ')).not.toContain('{monthBefore}');
    const loss = facts({ figures: monthFigures({ ...sales, taxablePaise: 10_000 }, spent, true) });
    expect(loss.facts.join(' ')).toContain('a loss of {profit}');
    expect(loss.values['profit']).toBe('₹300');
  });

  it('copes with a month with no sales, no expenses or ten times the sales', () => {
    const noSales: MonthFigures = monthFigures({ billCount: 0, taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 }, spent, true);
    expect(facts({ figures: noSales }).facts).toContain('No bills were made.');
    expect(facts({ figures: monthFigures(sales, nothing, true) }).facts).toContain('No expenses were entered.');
    const small = monthFigures({ ...sales, taxablePaise: 100 }, nothing, true);
    expect(facts({ before: { period: periodOf('2026-10', 1), figures: small } }).facts).toContain('Sales were {sales}, much higher than in {monthBefore}.');
  });

  it('puts the figures in, and refuses a reply with a number, an unknown name, a missing one or another language', () => {
    const { values } = facts();
    expect(fillText(' In {month} you sold {sales}.\n The profit was {profit}. ', values, 'en')).toBe(
      'In November 2026 you sold ₹1,000. The profit was ₹600.',
    );
    for (const [reply, reason] of [
      ['You sold {sales} and kept {profit}, up 25.', 'a number was written'],
      ['You sold {sales} and kept ₹{profit}.', 'a number was written'],
      ['మీరు {sales} అమ్మారు, {profit} మిగిలింది, ౨౫ ఎక్కువ.', 'a number was written'],
      ['You sold {sale} and kept {profit}.', 'unknown placeholder {sale}'],
      ['You sold {sales} and kept { profit }.', 'not written as'],
      ['You sold {sales}.', '{profit} is missing'],
      ['{sales}, {profit}.', 'not in the language'],
      [`You sold {sales} and kept {profit}. ${'Good. '.repeat(120)}`, 'too long'],
    ] as const) {
      expect(() => fillText(reply, values, 'en'), reply).toThrow(reason);
    }
    expect(() => fillText('You sold {sales} and kept {profit}.', values, 'te')).toThrow('not in the language');
  });
});

describe('the report routes', () => {
  const as = (uid: string) => ({ Authorization: `Bearer valid:${uid}` });
  let now: Date;
  let app: Express;
  let stores: ReturnType<typeof memoryStores>;
  let pdf: ReturnType<typeof pdfDeps>;
  let accounts: ReturnType<typeof fakeAccounts>;
  let keys = 0;
  const key = () => `report-test-${String(++keys).padStart(8, '0')}`;

  beforeEach(async () => {
    now = new Date('2026-11-18T05:00:00Z');
    stores = memoryStores(() => now);
    pdf = pdfDeps();
    accounts = fakeAccounts();
    app = createApp({ logger: pino({ level: 'silent' }), version: 'test', checks: [], accounts, ...stores, ...pdf, now: () => now });
    await request(app)
      .post('/v1/business')
      .set(as('a'))
      .send({ ...validSetup(), gstType: 'regular', gstin: testGstin('36') });
  });

  const sell = async (name: string, qty: number, ratePaise: number) => {
    const draft = {
      customerId: null,
      dueDate: '2026-12-31',
      notes: null,
      lines: [{ itemId: null, name, hsnSac: null, unit: 'KGS', qty, ratePaise, rateIncludesTax: false, gstRate: 500, discount: null }],
    };
    // A customer's bill, left as udhaar (D40), so it can still be cancelled.
    const buyer = await request(app).post('/v1/customers').set(as('a')).send({ name: 'Ravi', stateCode: '36', whatsapp: '9000000001' });
    const made = await request(app)
      .post('/v1/invoices')
      .set(as('a'))
      .set('Idempotency-Key', key())
      .send({ ...draft, customerId: buyer.body.id });
    const issued = await request(app).post(`/v1/invoices/${made.body.id}/issue`).set(as('a'));
    expect(issued.status, JSON.stringify(made.body)).toBe(200);
    return issued.body.id as string;
  };
  const spend = (over: object = {}) =>
    request(app)
      .post('/v1/expenses')
      .set(as('a'))
      .set('Idempotency-Key', key())
      .send({ date: '2026-11-10', vendor: 'Metro', amountPaise: 11_800, gstPaise: 1_800, category: 'stock_purchase', ownCategory: null, mode: 'cash', note: null, captureId: null, ...over });
  const report = async (query = 'month=2026-11&language=en', uid = 'a') =>
    (await request(app).get(`/v1/reports/monthly?${query}`).set(as(uid))).body;
  const explain = (body: object = { month: '2026-11', language: 'en' }) =>
    request(app).post('/v1/reports/monthly/explain').set(as('a')).send(body);

  const provider = (reply: string): Provider & { calls: ModelCall[] } => {
    const calls: ModelCall[] = [];
    return {
      name: 'groq',
      model: 'test-model',
      perMinute: 100,
      perDay: 100,
      trainsOnData: false,
      visionModel: null,
      calls,
      adapter: {
        async call(call) {
          calls.push(call);
          return { text: JSON.stringify({ text: reply }), tokens: 10 };
        },
      },
    };
  };
  const work = async (model: Provider) => {
    const job = stores.insightsQueue.requests.at(-1);
    const runs = memoryRuns();
    const router = createAiRouter({ providers: [model], quota: memoryProviderQuota(), clock: () => now.getTime() });
    const result = await writeExplanation({ ...stores, accounts: accounts.store, runs, router, clock: () => now.getTime() }, job, 'job');
    return { result, runs: runs.runs };
  };

  it('adds up bills issued and not cancelled, and expenses, of that month only', async () => {
    await sell('Rice', 2_000, 10_000);
    const cancelled = await sell('Rice', 1_000, 10_000);
    await request(app).post(`/v1/invoices/${cancelled}/cancel`).set(as('a')).send({ reason: null });
    await spend();
    await spend({ date: '2026-10-31' });
    expect(await report()).toEqual({
      month: '2026-11',
      from: '2026-11-01',
      to: '2026-11-30',
      sales: { billCount: 1, taxablePaise: 20_000, cgstPaise: 500, sgstPaise: 500, igstPaise: 0, gstPaise: 1_000 },
      expenses: {
        totalPaise: 11_800,
        gstPaise: 1_800,
        countedPaise: 10_000,
        categories: [{ category: 'stock_purchase', ownCategory: null, amountPaise: 11_800, count: 1 }],
      },
      gstIsCost: false,
      profitPaise: 10_000,
      explanation: { state: 'none', text: null },
    });
    expect((await report('month=2026-10&language=en')).profitPaise).toBe(-10_000);
    await request(app).post('/v1/business').set(as('b')).send({ ...validSetup(), gstType: 'unregistered', gstin: null });
    expect(await report(undefined, 'b')).toMatchObject({ sales: { billCount: 0 }, expenses: { totalPaise: 0 }, gstIsCost: true });
    for (const bad of ['', 'month=2026-13&language=en', 'month=2026-11&language=fr']) {
      expect((await request(app).get(`/v1/reports/monthly?${bad}`).set(as('a'))).status).toBe(400);
    }
  });

  it('has the month explained once, and forgets the text when the figures change', async () => {
    expect((await explain()).body.error.code).toBe('invalid_state');
    await sell('Rice', 2_000, 10_000);
    await spend();
    expect((await explain()).body).toEqual({ state: 'writing', text: null });
    expect((await explain()).body.state).toBe('writing');
    expect(stores.insightsQueue.requests).toHaveLength(1);
    expect((await report()).explanation.state).toBe('writing');

    const model = provider('So far you sold {sales} and kept {profit}.');
    const { result, runs } = await work(model);
    expect(result).toEqual({ state: 'ready' });
    expect(JSON.stringify(model.calls)).not.toMatch(/Metro|Rice|200|₹/);
    expect(runs).toMatchObject([{ agent: 'insights', step: 'explain', captureId: null, error: null }]);
    expect((await report()).explanation).toEqual({ state: 'ready', text: 'So far you sold ₹200 and kept ₹100.' });
    expect((await explain()).body.state).toBe('ready');
    // Another language is another text.
    expect((await report('month=2026-11&language=te')).explanation.state).toBe('none');

    await spend({ amountPaise: 5_000, gstPaise: 0 });
    expect((await report()).explanation).toEqual({ state: 'none', text: null });
  });

  it('asks a second time after a bad reply, then says it failed; a text never delivered fails too', async () => {
    await sell('Rice', 2_000, 10_000);
    await explain();
    const model = provider('You sold 200 rupees.');
    expect((await work(model)).result).toEqual({ state: 'failed' });
    expect(model.calls).toHaveLength(2);
    expect(JSON.stringify(model.calls[1])).toContain('was rejected');
    expect((await report()).explanation.state).toBe('failed');
    expect((await explain()).body.state).toBe('writing');
    now = new Date(now.getTime() + 4 * 60_000);
    expect((await report()).explanation.state).toBe('failed');
  });

  it("stays off without AI, and within the shop's daily AI limit", async () => {
    await sell('Rice', 2_000, 10_000);
    stores.ai.dailyLimit = 0;
    expect((await explain()).status).toBe(429);
    stores.ai.enabled = false;
    expect((await report()).explanation).toEqual({ state: 'off', text: null });
    expect((await explain()).status).toBe(409);
  });

  it('exports the same figures as CSV at once and as a PDF once the worker has made it', async () => {
    await sell('Rice', 2_000, 10_000);
    await spend({ category: 'other', ownCategory: '=Puja, etc' });
    const file = (format: string, language = 'en') =>
      request(app).get(`/v1/reports/monthly/file?month=2026-11&format=${format}&language=${language}`).set(as('a')).responseType('blob');
    const csv = (await file('csv')).body.toString('utf8') as string;
    expect(csv.startsWith('\uFEFFMonthly summary,November 2026,')).toBe(true);
    expect(csv).toContain('not a GST return');
    expect(csv).toContain(`"'=Puja, etc",118.00`);
    expect(csv).toContain('Sales before GST,200.00');
    expect(csv).toContain('Profit,Profit,100.00');

    expect((await file('pdf')).status).toBe(202);
    const job = pdf.pdfQueue.reports.at(-1);
    let html = '';
    const maker = {
      make: async (page: string) => ((html = page), new TextEncoder().encode('%PDF')),
      close: async () => {},
    };
    await makeReportPdf({ ...stores, accounts: accounts.store, files: pdf.files, maker }, job);
    const made = await file('pdf');
    expect([made.status, made.body.toString()]).toEqual([200, '%PDF']);
    expect(html).toContain('not a GST return');
    expect(html).toContain('₹200.00');
    expect(html).toContain('=Puja, etc');
    expect(html.match(/GSTIN/g)).toHaveLength(1);
    // Changed figures are a new file.
    await spend();
    expect((await file('pdf')).status).toBe(202);
  });

  it("follows the shop's own month, in the figures, the file and the top sellers (D34)", async () => {
    await sell('Rice', 2_000, 10_000);
    await spend({ date: '2026-11-14', amountPaise: 1_000, gstPaise: 0 });
    await spend({ date: '2026-12-14', amountPaise: 2_000, gstPaise: 0 }).expect(400);
    const record = (monthStartDay: number) =>
      request(app).put('/v1/business').set(as('a')).send(businessRecord({ gstType: 'regular', gstin: testGstin('36'), monthStartDay }));
    expect((await record(29)).status).toBe(400);
    expect((await record(15)).body.monthStartDay).toBe(15);
    expect(await report()).toMatchObject({
      from: '2026-11-15',
      to: '2026-12-14',
      sales: { billCount: 1 },
      expenses: { totalPaise: 0 },
    });
    expect(await report('month=2026-10&language=en')).toMatchObject({ sales: { billCount: 0 }, expenses: { totalPaise: 1_000 } });
    const csv = await request(app).get('/v1/reports/monthly/file?month=2026-11&format=csv&language=en').set(as('a')).responseType('blob');
    expect(csv.body.toString('utf8')).toContain('15 November 2026 – 14 December 2026');
    now = new Date('2026-12-02T05:00:00Z');
    expect((await request(app).get('/v1/insights').set(as('a'))).body.month).toMatchObject({ from: '2026-11-15' });
    // The expense list stays by calendar month.
    expect((await request(app).get('/v1/expenses?month=2026-11').set(as('a'))).body.totalPaise).toBe(1_000);
  });

  it('names what sold most this week and this month', async () => {
    now = new Date('2026-11-12T05:00:00Z');
    await sell('Rice', 9_000, 1_000);
    now = new Date('2026-11-18T05:00:00Z');
    await sell('Saffron', 100, 1_000_000);
    await sell('saffron', 100, 1_000_000);
    const { body } = await request(app).get('/v1/insights').set(as('a'));
    expect(body).toMatchObject({ today: '2026-11-18', week: { from: '2026-11-16' }, month: { from: '2026-11-01' } });
    const saffron = { name: 'saffron', unit: 'KGS', qty: 200, revenuePaise: 200_000 };
    expect(body.week.byQuantity).toEqual([saffron]);
    expect(body.month.byRevenue[0]).toEqual(saffron);
    expect(body.month.byQuantity[0]).toMatchObject({ name: 'Rice', qty: 9_000 });
  });
});
