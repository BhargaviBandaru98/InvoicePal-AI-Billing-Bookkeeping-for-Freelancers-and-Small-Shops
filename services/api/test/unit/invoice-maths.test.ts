import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  addDays,
  docTypeFor,
  financialYear,
  indiaDate,
  invoiceNumber,
  invoiceTotals,
  InvoiceMathsError,
  lineAmounts,
  supplyFor,
  type LineAmounts,
  type LineInput,
  type Supply,
  type Totals,
} from "../../src/domain/invoice.js";

type Vectors = {
  lines: {
    note: string;
    supply: Supply;
    line: LineInput;
    expect: LineAmounts;
  }[];
  errors: { note: string; supply: Supply; line: LineInput; code: string }[];
  totals: { note: string; lines: LineAmounts[]; expect: Totals }[];
};
const vectors = JSON.parse(
  readFileSync(
    new URL(
      "../../../../packages/contract/test-vectors/invoice-maths.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as Vectors;

describe("line maths (FR-2.4, FR-2.6)", () => {
  for (const c of vectors.lines) {
    it(c.note, () => expect(lineAmounts(c.line, c.supply)).toEqual(c.expect));
  }
  for (const c of vectors.errors) {
    it(`refuses: ${c.note}`, () => {
      expect(() => lineAmounts(c.line, c.supply)).toThrow(InvoiceMathsError);
      expect(() => lineAmounts(c.line, c.supply)).toThrow(c.code);
    });
  }

  it("never gives CGST and SGST different amounts, and never a fraction of a paisa", () => {
    for (let rate = 0; rate <= 4000; rate += 25) {
      for (const ratePaise of [1, 99, 333, 6050, 99999]) {
        for (const rateIncludesTax of [true, false]) {
          const a = lineAmounts(
            {
              qty: 1750,
              ratePaise,
              rateIncludesTax,
              gstRate: rate,
              discount: null,
            },
            { chargesGst: true, interState: false },
          );
          expect(a.cgstPaise).toBe(a.sgstPaise);
          for (const v of Object.values(a))
            expect(Number.isInteger(v)).toBe(true);
          // A price that includes GST ends up within a paisa per tax of the price charged.
          if (rateIncludesTax)
            expect(Math.abs(a.totalPaise - a.grossPaise)).toBeLessThanOrEqual(
              1,
            );
        }
      }
    }
  });
});

describe("invoice totals (FR-2.6)", () => {
  for (const c of vectors.totals) {
    it(c.note, () => expect(invoiceTotals(c.lines)).toEqual(c.expect));
  }
});

describe("document type and supply (FR-2.1, FR-2.4)", () => {
  it("a regular business issues tax invoices; composition and unregistered ones bills of supply", () => {
    expect(docTypeFor("regular")).toBe("tax_invoice");
    expect(docTypeFor("composition")).toBe("bill_of_supply");
    expect(docTypeFor("unregistered")).toBe("bill_of_supply");
  });

  it("charges GST only for a regular business, and IGST only across states", () => {
    expect(supplyFor("regular", "36", "36")).toEqual({
      chargesGst: true,
      interState: false,
    });
    expect(supplyFor("regular", "36", "37")).toEqual({
      chargesGst: true,
      interState: true,
    });
    expect(supplyFor("composition", "36", "37")).toEqual({
      chargesGst: false,
      interState: true,
    });
  });
});

describe("dates and numbering (FR-2.3)", () => {
  it("uses the date in India, not UTC", () => {
    expect(indiaDate(new Date("2026-03-31T18:29:59Z"))).toBe("2026-03-31");
    expect(indiaDate(new Date("2026-03-31T18:30:00Z"))).toBe("2026-04-01");
  });

  it("runs the financial year from April to March", () => {
    expect(financialYear("2026-04-01")).toBe("2026-27");
    expect(financialYear("2027-03-31")).toBe("2026-27");
    expect(financialYear("2027-04-01")).toBe("2027-28");
    expect(financialYear("2099-12-01")).toBe("2099-00");
  });

  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-28", 7)).toBe("2027-01-04");
    expect(addDays("2028-02-25", 7)).toBe("2028-03-03");
  });

  it("builds numbers of at most 16 characters", () => {
    expect(invoiceNumber("INV", "2026-27", 1)).toBe("INV/2026-27/0001");
    expect(invoiceNumber("INV", "2026-27", 9999)).toBe("INV/2026-27/9999");
    expect(invoiceNumber("INV", "2026-27", 12345)).toBe("INV/2627/12345");
    expect(invoiceNumber("A", "2026-27", 12345)).toBe("A/2026-27/12345");
    expect(() => invoiceNumber("INV", "2026-27", 123_456_789)).toThrow();
  });
});
