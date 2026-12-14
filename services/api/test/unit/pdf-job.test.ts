import type { Job } from 'bullmq';
import { describe, expect, it } from 'vitest';
import type { PdfJobData } from '../../src/queue/queues.js';
import type { PdfMaker } from '../../src/worker/pdf.js';
import { pdfProcessor } from '../../src/worker/processors/pdf.js';
import { memoryFiles, memoryInvoices } from '../fakes.js';

const job = (data: PdfJobData) => ({ data }) as Job<PdfJobData>;

function setup() {
  const invoices = memoryInvoices();
  const files = memoryFiles();
  const made: string[] = [];
  const maker: PdfMaker = {
    async make(html) {
      made.push(html);
      return new TextEncoder().encode('%PDF');
    },
    async close() {},
  };
  return { invoices, files, made, run: pdfProcessor({ invoices, files, maker }) };
}

async function issuedBill(invoices: ReturnType<typeof memoryInvoices>) {
  const { invoice } = await invoices.createDraft('b1', 'key-0000000000000001', {
    docType: 'bill_of_supply',
    dueDate: '2026-12-18',
    customerId: null,
    customer: null,
    placeOfSupply: '36',
    interState: false,
    lines: [],
    totals: {
      taxablePaise: 0,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      subtotalPaise: 0,
      roundOffPaise: 0,
      totalPaise: 0,
    },
    notes: null,
  });
  const issued = await invoices.issue(
    'b1',
    invoice.id,
    {
      ...invoice,
      invoiceDate: '2026-12-11',
      financialYear: '2026-27',
      seller: {
        name: 'Shop',
        address: { line1: '1 Road', city: 'Hyderabad', pincode: '500001' },
        stateCode: '36',
        gstType: 'unregistered',
        gstin: null,
        phone: null,
        line: null,
        style: null,
      },
      prefix: 'INV',
      language: 'hi',
    },
    new Date(),
  );
  if (!issued) throw new Error('not issued');
  return issued;
}

describe('PDF job', () => {
  it('makes the PDF in the asked language, stores it and records it', async () => {
    const { invoices, files, made, run } = setup();
    const bill = await issuedBill(invoices);
    const result = await run(job({ businessId: 'b1', invoiceId: bill.id, language: 'hi' }));
    const key = `invoices/b1/${bill.id}/issued-0-hi.pdf`;
    expect(result).toEqual({ key });
    expect(made[0]).toContain('<html lang="hi">');
    expect(made[0]).toContain('data:font/woff2;base64,');
    expect(files.files.has(key)).toBe(true);
    expect((await invoices.share('b1', bill.id))?.pdfs.hi).toBe(key);
  });

  it('makes the cancelled PDF under its own name', async () => {
    const { invoices, run } = setup();
    const bill = await issuedBill(invoices);
    await invoices.cancel('b1', bill.id, null, new Date());
    expect(await run(job({ businessId: 'b1', invoiceId: bill.id, language: 'en' }))).toEqual({
      key: `invoices/b1/${bill.id}/cancelled-0-en.pdf`,
    });
  });

  it('skips a bill of another business, or a draft', async () => {
    const { invoices, run, made } = setup();
    const bill = await issuedBill(invoices);
    expect(await run(job({ businessId: 'b2', invoiceId: bill.id, language: 'en' }))).toEqual({ skipped: 'not_found' });
    const { invoice } = await invoices.createDraft('b1', 'key-0000000000000002', {
      ...bill,
      docType: 'bill_of_supply',
    });
    expect(await run(job({ businessId: 'b1', invoiceId: invoice.id, language: 'en' }))).toEqual({ skipped: 'draft' });
    expect(made).toHaveLength(0);
  });
});
