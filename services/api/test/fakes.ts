// In-memory stand-ins for Firebase and MongoDB, for fast unit tests of the HTTP layer.
import type { Identity, TokenVerifier } from '../src/auth/verifier.js';
import type { AccountStore, BusinessFields, BusinessRecord, SetupInput, UserRecord } from '../src/data/accounts.js';
import type { CustomerRecord, ItemRecord, ListQuery, MasterStore, Page } from '../src/data/masters.js';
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

/** In-memory customers and items, kept per business like the real store. */
export function memoryMasters(): MasterStore {
  const customers: (CustomerRecord & { businessId: string })[] = [];
  const items: (ItemRecord & { businessId: string })[] = [];
  let next = 1;
  const newId = () => (next++).toString(16).padStart(24, '0');
  const strip = <T extends { businessId: string }>({ businessId, ...rest }: T) => rest;
  const list = <T extends { businessId: string; name: string; archived: boolean }>(
    rows: T[],
    businessId: string,
    query: ListQuery,
    matches: (row: T, q: string) => boolean,
  ): Page<Omit<T, 'businessId'>> => {
    const found = rows
      .filter((r) => r.businessId === businessId && (query.includeArchived || !r.archived))
      .filter((r) => !query.q || matches(r, query.q.toLowerCase()))
      .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
    const data = found.slice(query.offset, query.offset + query.limit).map(strip);
    return { data, nextOffset: found.length > query.offset + query.limit ? query.offset + query.limit : null };
  };
  return {
    async listCustomers(businessId, query) {
      return list(customers, businessId, query, (c, q) => c.name.toLowerCase().includes(q) || (/^[0-9]+$/.test(q) && (c.whatsapp ?? '').includes(q)));
    },
    async getCustomer(businessId, id) {
      const found = customers.find((c) => c.businessId === businessId && c.id === id);
      return found ? strip(found) : null;
    },
    async createCustomer(businessId, fields) {
      const customer = { ...fields, archived: false, id: newId() };
      customers.push({ ...customer, businessId });
      return customer;
    },
    async saveCustomer(businessId, id, fields) {
      const found = customers.find((c) => c.businessId === businessId && c.id === id);
      if (!found) return null;
      Object.assign(found, fields);
      return strip(found);
    },
    async listItems(businessId, query) {
      return list(items, businessId, query, (i, q) => [i.name, ...i.aliases].some((n) => n.toLowerCase().includes(q)));
    },
    async getItem(businessId, id) {
      const found = items.find((i) => i.businessId === businessId && i.id === id);
      return found ? strip(found) : null;
    },
    async createItem(businessId, fields) {
      const item = { ...fields, archived: false, id: newId() };
      items.push({ ...item, businessId });
      return item;
    },
    async saveItem(businessId, id, fields) {
      const found = items.find((i) => i.businessId === businessId && i.id === id);
      if (!found) return null;
      Object.assign(found, fields);
      return strip(found);
    },
  };
}
