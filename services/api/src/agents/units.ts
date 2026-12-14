import type { Unit } from '../data/masters.js';

/** Units that convert into each other, to compare what was said with the item's own unit. */
const CONVERSIONS: Partial<Record<Unit, Partial<Record<Unit, number>>>> = {
  GMS: { KGS: 0.001 },
  KGS: { GMS: 1000, QTL: 0.01 },
  QTL: { KGS: 100 },
  MLT: { LTR: 0.001 },
  LTR: { MLT: 1000 },
  DOZ: { PCS: 12 },
  PCS: { DOZ: 1 / 12 },
};

export function convert(quantity: number, from: Unit, to: Unit): number | null {
  if (from === to) return quantity;
  const factor = CONVERSIONS[from]?.[to];
  return factor === undefined ? null : quantity * factor;
}
