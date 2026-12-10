/**
 * GST registration rules used by business setup (and later by customers, FR-3.1). Pure code.
 */

/** GST state codes accepted for new records. 25 (Daman and Diu) and 28 (old Andhra Pradesh) are retired. */
export const STATE_CODES = [
  '01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14', '15', '16', '17', '18',
  '19', '20', '21', '22', '23', '24', '26', '27', '29', '30', '31', '32', '33', '34', '35', '36', '37', '38', '97',
] as const;
export type StateCode = (typeof STATE_CODES)[number];

export const GST_TYPES = ['regular', 'composition', 'unregistered'] as const;
export type GstType = (typeof GST_TYPES)[number];

const GSTIN_FORMAT = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** The 15th character of a GSTIN, computed from the first 14 (base-36, weights 1 and 2 alternating). */
export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const value = CHARS.indexOf(first14.charAt(i));
    if (value < 0) throw new Error('GSTIN contains an invalid character');
    const product = value * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return CHARS.charAt((36 - (sum % 36)) % 36);
}

export type GstinProblem = 'format' | 'checksum' | 'state_mismatch';

/** Checks format, checksum and (when given) that the GSTIN belongs to the state. Null means valid. */
export function checkGstin(gstin: string, stateCode?: string): GstinProblem | null {
  if (!GSTIN_FORMAT.test(gstin)) return 'format';
  if (gstinCheckChar(gstin.slice(0, 14)) !== gstin.charAt(14)) return 'checksum';
  if (stateCode !== undefined && gstin.slice(0, 2) !== stateCode) return 'state_mismatch';
  return null;
}

/** Composition and regular businesses are registered and must have a GSTIN; unregistered ones must not. */
export function gstinRequired(gstType: GstType): boolean {
  return gstType !== 'unregistered';
}
