import { describe, expect, it } from 'vitest';
import { applyLedger, billStatus, type Credit, type Debt } from '../../src/domain/ledger.js';

const debt = (id: string, date: string, amountPaise: number, order = 0): Debt => ({ id, date, order, amountPaise });
const credit = (
  id: string,
  amountPaise: number,
  invoiceId: string | null = null,
  date = '2026-12-11',
  order = 0,
): Credit => ({
  id,
  invoiceId,
  date,
  order,
  amountPaise,
});
const paid = (debts: Debt[], credits: Credit[]) => Object.fromEntries(applyLedger(debts, credits).paid);

describe('applyLedger (D15)', () => {
  it('pays the oldest debts first, by date and then by the order they were made', () => {
    const debts = [debt('b2', '2026-12-10', 500, 2), debt('u1', '2026-12-01', 300), debt('b1', '2026-12-10', 400, 1)];
    expect(paid(debts, [credit('p1', 800)])).toEqual({ u1: 300, b1: 400, b2: 100 });
  });

  it('pays the named bill first; what it cannot take goes to the oldest others', () => {
    const debts = [debt('old', '2026-12-01', 1000), debt('new', '2026-12-10', 600)];
    expect(paid(debts, [credit('p1', 600, 'new')])).toEqual({ old: 0, new: 600 });
    expect(paid(debts, [credit('p1', 900, 'new')])).toEqual({ old: 300, new: 600 });
  });

  it('a payment against a bill wins over a general one already on it', () => {
    const debts = [debt('b1', '2026-12-01', 1000), debt('b2', '2026-12-02', 1000)];
    const general = credit('g', 1000, null, '2026-12-01');
    expect(paid(debts, [general])).toEqual({ b1: 1000, b2: 0 });
    // Recorded later against b1: the general payment moves on to b2.
    expect(paid(debts, [general, credit('p', 400, 'b1', '2026-12-05')])).toEqual({ b1: 1000, b2: 400 });
  });

  it('keeps what is left as advance, and the balance goes below zero', () => {
    const result = applyLedger([debt('b1', '2026-12-01', 1000)], [credit('p1', 1500)]);
    expect(result).toMatchObject({ balancePaise: -500, advancePaise: 500, oldestUnpaidDate: null });
  });

  it('gives the balance and the oldest unpaid date', () => {
    const result = applyLedger(
      [debt('u1', '2026-11-20', 300), debt('b1', '2026-12-01', 1000)],
      [credit('p1', 500, null, '2026-12-05')],
    );
    expect(result).toMatchObject({ balancePaise: 800, advancePaise: 0, oldestUnpaidDate: '2026-12-01' });
    expect(applyLedger([], [])).toMatchObject({ balancePaise: 0, advancePaise: 0, oldestUnpaidDate: null });
  });

  it('a credit for a bill that is not in the ledger becomes general credit', () => {
    expect(paid([debt('b1', '2026-12-01', 1000)], [credit('p1', 300, 'gone')])).toEqual({ b1: 300 });
  });
});

describe('billStatus', () => {
  it('is issued with nothing paid, part-paid with some, paid with all', () => {
    expect(billStatus(1000, 0)).toBe('issued');
    expect(billStatus(1000, 1)).toBe('partially_paid');
    expect(billStatus(1000, 999)).toBe('partially_paid');
    expect(billStatus(1000, 1000)).toBe('paid');
  });
});
