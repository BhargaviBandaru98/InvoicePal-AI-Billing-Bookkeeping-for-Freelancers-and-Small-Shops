import type { ModelAdapter } from '../src/ai/model.js';
import type { Provider } from '../src/ai/providers.js';
import { createAiRouter, type AiRouter } from '../src/ai/router.js';
import { processCapture } from '../src/worker/processors/capture.js';
import { memoryExpenses, memoryFiles, memoryMasters, memoryInvoices, memoryCaptures, memoryProviderQuota, memoryRuns, noAi } from '../test/fakes.js';
import { CUSTOMERS, ITEMS, type Bill, type CustomerKey, type ItemKey } from './bills.js';
import type { Drafted } from './score.js';

// Runs one test bill through the worker's own code (processCapture) with stores in memory: the parser, masking, the
// AI router, the reply check, matching and the draft are all the real ones, so the eval measures what an owner gets.

const BUSINESS = 'b1';
const CAPTURED_AT = Date.parse('2026-12-12T05:00:00Z');

/** Which model reads a bill the parser is not sure of, and which one matches left-over names (D21). */
export type Models = { read: Provider; match: Provider; adapterFor: (provider: Provider) => ModelAdapter };

const single = (provider: Provider, adapter: ModelAdapter): AiRouter =>
  // The eval paces its own calls, so the day's limit does not apply here.
  createAiRouter({ providers: [{ ...provider, perDay: Infinity, adapter }], quota: memoryProviderQuota() });

export async function runBill(bill: Bill, models: Models | null): Promise<{ drafted: Drafted; sure: boolean; askedAi: boolean }> {
  const masters = memoryMasters();
  const customers = new Map<string, CustomerKey>();
  const items = new Map<string, ItemKey>();
  for (const [key, name] of Object.entries(CUSTOMERS)) {
    const saved = await masters.createCustomer(BUSINESS, { name, whatsapp: null, gstin: null, stateCode: '36', address: null, language: 'en', remindersOff: false });
    customers.set(saved.id, key as CustomerKey);
  }
  for (const [key, { name, aliases, unit, rate }] of Object.entries(ITEMS)) {
    const saved = await masters.createItem(BUSINESS, {
      ...{ name, aliases, unit, hsnSac: null, ratePaise: Math.round(rate * 100), rateIncludesTax: true, gstRate: 0 },
      ...{ trackStock: false, lowStockAt: null, stockQty: 0 },
    });
    items.set(saved.id, key as ItemKey);
  }

  const captures = memoryCaptures();
  const invoices = memoryInvoices(masters);
  const runs = memoryRuns();
  const { capture } = await captures.create(BUSINESS, bill.id, { kind: 'text', intent: 'sale', text: bill.text });
  const ai = noAi();
  if (models) {
    const read = single(models.read, models.adapterFor(models.read));
    const match = single(models.match, models.adapterFor(models.match));
    ai.router = {
      available: true,
      readsPhotos: false,
      hasPrivate: true,
      route: (schema, call, onFailedCall) => (call.privateOnly ? match : read).route(schema, call, onFailedCall),
    };
  }
  await processCapture(
    {
      ...{ captures, masters, expenses: memoryExpenses(), invoices, runs, files: memoryFiles(), ai, clock: () => CAPTURED_AT },
      accounts: {
        getBusiness: async () => ({
          ...{ id: BUSINESS, name: 'Eval Kirana', address: { line1: '1 Main Road', city: 'Hyderabad', pincode: '500001' } },
          ...{ stateCode: '36', gstType: 'unregistered', gstin: null, billPhone: null, billLine: null, invoicePrefix: 'INV', language: 'en', reminderDefaults: { enabled: true, daysFromDue: [-1, 0, 3, 7] }, monthStartDay: 1, keepBills: 'eight_years', keepBillsYears: null, billStyle: { layout: 'plain', color: 'black', font: 'sans', heading: null } },
        }),
      },
    },
    { businessId: BUSINESS, captureId: capture.id, jobId: null },
  );

  const done = await captures.get(BUSINESS, capture.id);
  if (!done) throw new Error('capture lost');
  const invoice = done.invoiceId === null ? null : await invoices.get(BUSINESS, done.invoiceId);
  return {
    sure: runs.runs.some((r) => r.step === 'extract' && (r.output as { sure: boolean } | null)?.sure === true),
    askedAi: done.extractedBy === 'ai',
    drafted: {
      customer: invoice?.customerId ? (customers.get(invoice.customerId) ?? null) : null,
      customerFlagged: done.flags.some((f) => f.line === null && f.code !== 'total_differs'),
      lines: (invoice?.lines ?? []).map((l, line) => ({
        item: l.itemId ? (items.get(l.itemId) ?? null) : null,
        qty: l.qty / 1000,
        unit: l.unit,
        ratePaise: l.ratePaise,
        discountPaise: l.discount?.value ?? 0,
        flagged: done.flags.some((f) => f.line === line),
      })),
      statedTotal: done.extraction?.statedTotal ?? null,
      totalFlagged: done.flags.some((f) => f.code === 'total_differs'),
    },
  };
}
