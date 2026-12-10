// In-memory stand-ins for Firebase and MongoDB, for fast unit tests of the HTTP layer.
import type { Identity, TokenVerifier } from '../src/auth/verifier.js';
import type { AccountStore, BusinessFields, BusinessRecord, SetupInput, UserRecord } from '../src/data/accounts.js';
import type { AccountDeps } from '../src/http/accounts.js';
import type { RateLimiter } from '../src/http/rate-limit.js';
import { gstinCheckChar } from '../src/domain/gst.js';

/** Accepts tokens of the form "valid:<uid>"; anything else is rejected like a forged token. */
export const fakeVerifier: TokenVerifier = {
  async verify(token): Promise<Identity> {
    if (!token.startsWith('valid:')) throw new Error('invalid signature');
    const uid = token.slice('valid:'.length);
    return { uid, name: `Owner ${uid}`, email: `${uid}@example.com` };
  },
};

export function memoryStore(): AccountStore {
  const users = new Map<string, UserRecord & { uid: string }>();
  const businesses = new Map<string, BusinessRecord>(); // by owner id
  let next = 1;
  return {
    async ensureUser(identity) {
      const existing = [...users.values()].find((u) => u.uid === identity.uid);
      if (existing) return existing;
      const user = {
        uid: identity.uid,
        id: `u${next++}`,
        name: identity.name,
        email: identity.email,
        phone: null,
        appLanguage: 'en' as const,
        termsAcceptedAt: null,
      };
      users.set(user.id, user);
      return user;
    },
    async findBusiness(ownerId) {
      return businesses.get(ownerId) ?? null;
    },
    async setUpBusiness(ownerId, input: SetupInput) {
      if (businesses.has(ownerId)) return null;
      const { ownerPhone, appLanguage, ...fields } = input;
      const business = { ...fields, id: `b${next++}` };
      businesses.set(ownerId, business);
      const user = users.get(ownerId);
      if (!user) throw new Error('owner not found');
      Object.assign(user, { phone: ownerPhone, appLanguage, termsAcceptedAt: new Date('2026-12-10T00:00:00Z') });
      return { user, business };
    },
    async updateBusiness(ownerId, fields: BusinessFields) {
      const current = businesses.get(ownerId);
      if (!current) return null;
      const updated = { ...fields, id: current.id };
      businesses.set(ownerId, updated);
      return updated;
    },
  };
}

export const noRateLimit: RateLimiter = async () => 0;

export const fakeAccounts = (overrides: Partial<AccountDeps> = {}): AccountDeps => ({
  verifier: fakeVerifier,
  store: memoryStore(),
  rateLimit: noRateLimit,
  ...overrides,
});

/** A valid GSTIN for a state, made up for tests. */
export const testGstin = (state: string) => {
  const first14 = `${state}ABCDE1234F1Z`;
  return first14 + gstinCheckChar(first14);
};

export const validSetup = () => ({
  name: 'Lakshmi Kirana',
  address: { line1: '12-3 Main Road', city: 'Hyderabad', pincode: '500001' },
  stateCode: '36',
  gstType: 'regular',
  gstin: testGstin('36'),
  invoicePrefix: 'INV',
  language: 'te',
  reminderDefaults: { enabled: true },
  ownerPhone: '9876543210',
  appLanguage: 'te',
  acceptTerms: true,
});
