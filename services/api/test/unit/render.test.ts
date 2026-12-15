import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BILL_LAYOUTS, type Language } from '../../src/data/accounts.js';
import type { InvoiceRecord } from '../../src/data/invoices.js';
import { UNITS } from '../../src/data/masters.js';
import { STATE_CODES } from '../../src/domain/gst.js';
import { invoiceTotals, lineAmounts, missingBuyerAddress, supplyFor } from '../../src/domain/invoice.js';
import { FONT_FILES, fontBytes, fontFaces } from '../../src/render/fonts.js';
import { indianDate, percent, quantity, rupees } from '../../src/render/format.js';
import { isPrintable, renderInvoice, type PrintableInvoice } from '../../src/render/invoice.js';
import { LANGS, STATE_NAMES, UNIT_NAMES } from '../../src/render/names.js';
import { t } from '../../src/render/strings.js';

describe('Indian formats (FR-8.3)', () => {
  it('groups rupees the Indian way', () => {
    expect(rupees(0)).toBe('₹0.00');
    expect(rupees(5)).toBe('₹0.05');
    expect(rupees(99_999)).toBe('₹999.99');
    expect(rupees(100_000)).toBe('₹1,000.00');
    expect(rupees(12_345_678)).toBe('₹1,23,456.78');
    expect(rupees(1_000_000_000_00)).toBe('₹1,00,00,00,000.00');
    expect(rupees(-25)).toBe('-₹0.25');
  });

  it('writes quantities, rates and dates', () => {
    expect(quantity(2500)).toBe('2.5');
    expect(quantity(1000)).toBe('1');
    expect(quantity(5)).toBe('0.005');
    expect(percent(1800)).toBe('18%');
    expect(percent(25)).toBe('0.25%');
    expect(percent(0)).toBe('0%');
    expect(indianDate('2026-12-18')).toBe('18-12-2026');
  });
});

describe('names and strings', () => {
  const arb = (lang: Language) =>
    JSON.parse(
      readFileSync(new URL(`../../../../apps/app/lib/l10n/app_${lang}.arb`, import.meta.url), 'utf8'),
    ) as Record<string, string>;

  it('has every unit, in the words the app uses', () => {
    for (const lang of LANGS) {
      const app = arb(lang);
      for (const unit of UNITS) {
        expect(UNIT_NAMES[unit][lang]).toBe(app[`unit${unit[0]}${unit.slice(1).toLowerCase()}`]);
      }
    }
  });

  it('has every state the API accepts, as the app names them', () => {
    const states = readFileSync(new URL('../../../../apps/app/lib/domain/states.dart', import.meta.url), 'utf8');
    for (const code of STATE_CODES) {
      for (const lang of LANGS) expect(states).toContain(`${lang}: '${STATE_NAMES[code][lang]}'`);
    }
  });

  it('fills placeholders', () => {
    expect(t('en', 'forShop', { shop: 'Lakshmi' })).toBe('For Lakshmi');
    expect(t('hi', 'forShop', { shop: 'Lakshmi' })).toBe('Lakshmi के लिए');
  });
});

describe('fonts', () => {
  it('reads every font file and nothing else', () => {
    for (const f of FONT_FILES) expect(fontBytes(f.file)?.length).toBeGreaterThan(1000);
    expect(fontBytes('../package.json')).toBeUndefined();
  });

  it('covers the rupee sign and both scripts', () => {
    const css = fontFaces('linked');
    expect(css).toContain('U+20A0-20AB,U+20AD-20C0'); // ₹ is U+20B9
    expect(css).toContain('U+0900-097F');
    expect(css).toContain('U+0C00-0C7F');
    expect(fontFaces('embedded')).toContain('data:font/woff2;base64,');
  });
});

function bill(
  over: { gstType?: 'regular' | 'composition' | 'unregistered'; customerState?: '36' | '29' } = {},
): PrintableInvoice {
  const gstType = over.gstType ?? 'regular';
  const place = over.customerState ?? '36';
  const supply = supplyFor(gstType, '36', place);
  const base = { qty: 2500, ratePaise: 6050, rateIncludesTax: true, gstRate: 500, discount: null };
  const lines = [
    { ...base, itemId: null, name: 'Rice', hsnSac: '1006', unit: 'KGS' as const, ...lineAmounts(base, supply) },
  ];
  const invoice: InvoiceRecord = {
    id: 'x',
    status: 'issued',
    paidPaise: 0,
    captureId: null,
    docType: gstType === 'regular' ? 'tax_invoice' : 'bill_of_supply',
    number: 'INV/2026-27/0001',
    financialYear: '2026-27',
    invoiceDate: '2026-12-11',
    dueDate: '2026-12-18',
    seller: {
      name: 'Lakshmi Kirana',
      address: { line1: '12-3 Main Road', city: 'Hyderabad', pincode: '500001' },
      stateCode: '36',
      gstType,
      gstin: gstType === 'unregistered' ? null : '36ABCDE1234F1Z5',
      phone: '9876543210',
      line: 'FSSAI 12345678901234',
      style: null,
    },
    customerId: 'c',
    customer: { name: 'Ravi', gstin: null, stateCode: place, address: null },
    placeOfSupply: place,
    interState: supply.interState,
    lines,
    totals: invoiceTotals(lines),
    notes: 'Thank you',
    language: 'en',
    createdAt: new Date(),
    issuedAt: new Date(),
    cancelledAt: null,
    cancelReason: null,
  };
  if (!isPrintable(invoice)) throw new Error('not printable');
  return invoice;
}

describe('invoice template (Rule 46 / Rule 49)', () => {
  it('prints a tax invoice within the state with CGST and SGST', () => {
    const html = renderInvoice(bill(), 'en', { kind: 'pdf' });
    for (const text of [
      'Tax Invoice',
      'INV/2026-27/0001',
      '11-12-2026',
      '18-12-2026',
      'Phone: 9876543210',
      'GSTIN: 36ABCDE1234F1Z5',
      'FSSAI 12345678901234',
      'Place of supply: Telangana (36)',
      'Reverse charge: No',
      '1006',
      '2.5 kg',
      '5%',
      'CGST',
      'SGST/UTGST',
      'Authorised signatory',
      'Thank you',
    ]) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain('IGST');
    expect(html).not.toContain('/assets/');
  });

  it('prints IGST for another state', () => {
    const html = renderInvoice(bill({ customerState: '29' }), 'en', { kind: 'pdf' });
    expect(html).toContain('IGST');
    expect(html).toContain('Place of supply: Karnataka (29)');
    expect(html).not.toContain('CGST');
  });

  it('prints no tax for a composition shop (bill of supply) or one without a GST number (bill, D28)', () => {
    const composition = renderInvoice(bill({ gstType: 'composition' }), 'hi', { kind: 'pdf' });
    expect(composition).toContain('बिल ऑफ़ सप्लाई');
    expect(composition).toContain('कंपोज़िशन करदाता');
    expect(composition).not.toContain('CGST');
    const unregistered = renderInvoice(bill({ gstType: 'unregistered' }), 'en', { kind: 'page', pdfUrl: '/x' });
    expect(unregistered).toContain('<h1>Bill</h1>');
    expect(unregistered).not.toContain('Bill of Supply');
    expect(unregistered).not.toContain('GST');
    expect(unregistered).not.toContain('Composition');
  });

  it('leaves out what the shop does not print: phone, extra line, HSN codes (D28)', () => {
    const base = bill();
    const plain = { ...base, seller: { ...base.seller, phone: null, line: null }, lines: base.lines.map((l) => ({ ...l, hsnSac: null })) };
    const html = renderInvoice(plain, 'en', { kind: 'page', pdfUrl: '/x' });
    expect(html).not.toContain('Phone');
    expect(html).not.toContain('FSSAI');
    expect(html).not.toContain('HSN');
    expect(html).not.toContain('Discount');
  });

  it('prints every look with all the fields GST asks for, and the heading as text (D38)', () => {
    const base = bill();
    for (const layout of BILL_LAYOUTS) {
      const style = { layout, color: 'maroon', font: 'serif', heading: 'Rice & <b>dal</b>' } as const;
      const html = renderInvoice({ ...base, seller: { ...base.seller, style } }, 'en', { kind: 'page', pdfUrl: '/x' });
      expect(html).toContain('Rice &amp; &lt;b&gt;dal&lt;/b&gt;');
      expect(html).toContain('#8a1c2b');
      expect(html).toContain('/assets/noto-serif-telugu-telugu-400-normal.woff2');
      expect(html).not.toContain('/assets/noto-sans');
      for (const text of ['<h1>Lakshmi Kirana</h1>', 'GSTIN: 36ABCDE1234F1Z5', 'INV/2026-27/0001', '11-12-2026', 'Tax Invoice', 'CGST', '1006']) {
        expect(html).toContain(text);
      }
    }
  });

  it('stamps a cancelled PDF', () => {
    const cancelled = { ...bill(), status: 'cancelled' as const, cancelledAt: new Date('2026-12-12T20:00:00Z') };
    const html = renderInvoice(cancelled, 'te', { kind: 'pdf' });
    expect(html).toContain('class="stamp">రద్దు');
    expect(html).toContain('13-12-2026'); // 20:00 UTC is the next day in India
  });

  it('shows what is paid and what is left (D15)', () => {
    const base = bill();
    const part = { ...base, status: 'partially_paid' as const, paidPaise: 10000 };
    const html = renderInvoice(part, 'hi', { kind: 'pdf' });
    expect(html).toContain('भुगतान हो चुका</span><span>₹100.00');
    expect(html).toContain(`बकाया रकम</span><span>${rupees(base.totals.totalPaise - 10000)}`);
    expect(renderInvoice(base, 'en', { kind: 'pdf' })).not.toContain('Amount paid');
  });
});

describe('Rule 46(e) check', () => {
  it('needs an address only for a tax invoice of Rs 50,000 or more to a buyer without a GSTIN', () => {
    const noAddress = { gstin: null, address: null };
    expect(missingBuyerAddress('tax_invoice', 5_000_000, null)).toBe(true);
    expect(missingBuyerAddress('tax_invoice', 5_000_000, noAddress)).toBe(true);
    expect(missingBuyerAddress('tax_invoice', 4_999_999, null)).toBe(false);
    expect(missingBuyerAddress('bill_of_supply', 9_000_000, null)).toBe(false);
    expect(missingBuyerAddress('tax_invoice', 5_000_000, { gstin: '36ABCDE1234F1Z5', address: null })).toBe(false);
    expect(missingBuyerAddress('tax_invoice', 5_000_000, { gstin: null, address: { line1: 'x' } })).toBe(false);
  });
});
