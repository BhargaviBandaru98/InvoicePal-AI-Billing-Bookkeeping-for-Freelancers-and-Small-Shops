// The real MongoDB report store: sales of a month, what was sold, and the text about a month, per business.
import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMongo, disconnectMongo } from '../../src/data/mongo.js';
import { createMongoInvoiceStore, type DraftFields } from '../../src/data/invoices.js';
import { createMongoReportStore } from '../../src/data/reports.js';

let mongo: StartedMongoDBContainer;

beforeAll(async () => {
  mongo = await new MongoDBContainer('mongo:8').start();
  await connectMongo(`${mongo.getConnectionString()}/invoicepal_reports?directConnection=true`);
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
});

afterAll(async () => {
  await disconnectMongo();
  await mongo?.stop();
});

describe('MongoDB report store', () => {
  const reports = createMongoReportStore();
  const invoices = createMongoInvoiceStore();
  const shopA = new Types.ObjectId().toString();
  const shopB = new Types.ObjectId().toString();
  let keys = 0;

  const bill = async (
    shop: string,
    invoiceDate: string,
    lines: { name: string; qty: number; taxablePaise: number; itemId?: string }[],
    docType: 'tax_invoice' | 'bill_of_supply' = 'tax_invoice',
  ) => {
    const taxablePaise = lines.reduce((s, l) => s + l.taxablePaise, 0);
    const fields: DraftFields = {
      docType,
      dueDate: '2026-12-31',
      customerId: null,
      customer: null,
      placeOfSupply: '36',
      interState: false,
      notes: null,
      lines: lines.map((l) => ({
        itemId: l.itemId ?? null,
        name: l.name,
        hsnSac: null,
        unit: 'KGS',
        qty: l.qty,
        ratePaise: 1,
        rateIncludesTax: false,
        gstRate: 500,
        discount: null,
        grossPaise: l.taxablePaise,
        discountPaise: 0,
        taxablePaise: l.taxablePaise,
        cgstPaise: 10,
        sgstPaise: 10,
        igstPaise: 0,
        totalPaise: l.taxablePaise + 20,
      })),
      totals: {
        taxablePaise,
        cgstPaise: 10,
        sgstPaise: 10,
        igstPaise: 0,
        subtotalPaise: taxablePaise + 20,
        roundOffPaise: 0,
        totalPaise: taxablePaise + 20,
      },
    };
    const { invoice } = await invoices.createDraft(shop, `report-key-${String(++keys).padStart(8, '0')}`, fields);
    const seller = {
      name: 'Shop',
      address: { line1: '1 Road', city: 'Hyderabad', pincode: '500001' },
      stateCode: '36' as const,
      gstType: 'regular' as const,
      gstin: null,
      phone: null,
      line: null,
      style: null,
    };
    await invoices.issue(
      shop,
      invoice.id,
      { ...fields, invoiceDate, financialYear: '2026-27', seller, prefix: 'INV', language: 'en' },
      new Date(`${invoiceDate}T05:00:00Z`),
    );
    return invoice.id;
  };

  it('adds up the bills of one month and one shop, without drafts and cancelled ones', async () => {
    await bill(shopA, '2026-11-01', [{ name: 'Rice', qty: 1000, taxablePaise: 500 }]);
    await bill(shopA, '2026-11-30', [{ name: 'Dal', qty: 2000, taxablePaise: 300 }]);
    await bill(shopA, '2026-12-01', [{ name: 'Dal', qty: 9000, taxablePaise: 900 }]);
    const cancelled = await bill(shopA, '2026-11-15', [{ name: 'Rice', qty: 5000, taxablePaise: 5000 }]);
    await invoices.cancel(shopA, cancelled, null, new Date());
    await bill(shopB, '2026-11-10', [{ name: 'Oil', qty: 1000, taxablePaise: 700 }], 'bill_of_supply');

    expect(await reports.sales(shopA, '2026-11-01', '2026-11-30')).toEqual({
      billCount: 2,
      taxablePaise: 800,
      cgstPaise: 20,
      sgstPaise: 20,
      igstPaise: 0,
      taxed: true,
    });
    expect(await reports.sales(shopB, '2026-11-01', '2026-11-30')).toMatchObject({ billCount: 1, taxed: false });
    expect(await reports.sales(shopB, '2026-10-01', '2026-10-31')).toMatchObject({ billCount: 0, taxablePaise: 0, taxed: null });
  });

  it('adds up what was sold by item, or by name when a line has none', async () => {
    const shop = new Types.ObjectId().toString();
    const itemId = new Types.ObjectId().toString();
    await bill(shop, '2026-12-07', [
      { name: 'Old name', qty: 1000, taxablePaise: 100, itemId },
      { name: 'loose tea', qty: 500, taxablePaise: 50 },
    ]);
    await bill(shop, '2026-12-08', [
      { name: 'New name', qty: 2000, taxablePaise: 200, itemId },
      { name: 'Loose Tea', qty: 500, taxablePaise: 60 },
    ]);
    const sold = await reports.soldItems(shop, '2026-12-07', '2026-12-08');
    expect(sold.sort((a, b) => b.qty - a.qty)).toEqual([
      { name: 'New name', unit: 'KGS', qty: 3000, revenuePaise: 300 },
      { name: 'Loose Tea', unit: 'KGS', qty: 1000, revenuePaise: 110 },
    ]);
    expect(await reports.soldItems(shop, '2026-12-09', '2026-12-09')).toEqual([]);
    expect(await reports.soldItems(shopB, '2026-12-07', '2026-12-08')).toEqual([]);
  });

  it('keeps one text for a month and a language', async () => {
    const startedAt = new Date('2026-12-01T05:00:00Z');
    await reports.saveExplanation(shopA, '2026-11', 'te', { key: 'k1', state: 'writing', text: null, startedAt });
    await reports.saveExplanation(shopA, '2026-11', 'te', { key: 'k2', state: 'ready', text: 'సరే', startedAt });
    expect(await reports.explanation(shopA, '2026-11', 'te')).toEqual({ key: 'k2', state: 'ready', text: 'సరే', startedAt });
    expect(await reports.explanation(shopA, '2026-11', 'en')).toBeNull();
    expect(await reports.explanation(shopB, '2026-11', 'te')).toBeNull();
  });
});
