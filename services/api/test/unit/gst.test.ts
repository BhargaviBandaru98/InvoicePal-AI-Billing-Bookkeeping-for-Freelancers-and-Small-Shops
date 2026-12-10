import { describe, expect, it } from 'vitest';
import { checkGstin, gstinCheckChar, gstinRequired } from '../../src/domain/gst.js';

// Builds a valid GSTIN for a state so tests do not depend on any real business's number.
const valid = (state: string) => {
  const first14 = `${state}ABCDE1234F1Z`;
  return first14 + gstinCheckChar(first14);
};

describe('GSTIN', () => {
  it('accepts a GSTIN with a correct check character', () => {
    expect(checkGstin(valid('36'))).toBeNull();
    expect(checkGstin(valid('36'), '36')).toBeNull();
  });

  it('matches a published example GSTIN checksum', () => {
    // 27AAPFU0939F1ZV is the sample used in GST portal documentation.
    expect(gstinCheckChar('27AAPFU0939F1Z')).toBe('V');
  });

  it('rejects a wrong check character', () => {
    const good = valid('29');
    const wrong = good.slice(0, 14) + (good.endsWith('A') ? 'B' : 'A');
    expect(checkGstin(wrong)).toBe('checksum');
  });

  it('rejects bad formats', () => {
    for (const bad of ['', '36ABCDE1234F1Z', '36abcde1234f1z5', '36ABCDE1234F1X5', '3XABCDE1234F1Z5', '36ABCDE1234F0Z5']) {
      expect(checkGstin(bad)).toBe('format');
    }
  });

  it('rejects a GSTIN from another state', () => {
    expect(checkGstin(valid('36'), '37')).toBe('state_mismatch');
  });

  it('requires a GSTIN only for registered businesses', () => {
    expect(gstinRequired('regular')).toBe(true);
    expect(gstinRequired('composition')).toBe(true);
    expect(gstinRequired('unregistered')).toBe(false);
  });
});
