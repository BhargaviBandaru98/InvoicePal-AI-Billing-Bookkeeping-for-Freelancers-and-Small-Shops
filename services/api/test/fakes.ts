// In-memory stand-ins for Firebase and MongoDB, for fast unit tests of the HTTP layer.
import type { Identity, TokenVerifier } from '../src/auth/verifier.js';
import type { AccountStore, BusinessFields, BusinessRecord, SetupInput, UserRecord } from '../src/data/accounts.js';
import { newShareToken, type InvoiceRecord, type InvoiceStore, type PdfKeys } from '../src/data/invoices.js';
import type { FileStore } from '../src/files/store.js';
import type { PdfJobData, PdfQueue } from '../src/queue/queues.js';
import type { CustomerRecord, ItemRecord, ListQuery, MasterStore, Page } from '../src/data/masters.js';
import { invoiceNumber } from '../src/domain/invoice.js';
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
      Object.assign(user, {
        phone: ownerPhone,
        appLanguage,
        termsAcceptedAt: new Date('2026-12-10T00:00:00Z'),
      });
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
/** Stock can be changed by the invoice fake, as Issue and Cancel do in MongoDB. */
export type MemoryMasters = MasterStore & {
  changeStock(businessId: string, itemId: string, delta: number, onlyTracked: boolean): boolean;
};

export function memoryMasters(): MemoryMasters {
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
    return {
      data,
      nextOffset: found.length > query.offset + query.limit ? query.offset + query.limit : null,
    };
  };
  return {
    async listCustomers(businessId, query) {
      return list(
        customers,
        businessId,
        query,
        (c, q) => c.name.toLowerCase().includes(q) || (/^[0-9]+$/.test(q) && (c.whatsapp ?? '').includes(q)),
      );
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
    changeStock(businessId, itemId, delta, onlyTracked) {
      const found = items.find((i) => i.businessId === businessId && i.id === itemId);
      if (!found || (onlyTracked && !found.trackStock)) return false;
      found.stockQty += delta;
      return true;
    },
  };
}

/** Invoices in memory, with the same rules as the MongoDB store: state checks, numbering, stock. */
export function memoryInvoices(masters?: MemoryMasters): InvoiceStore & {
  movements: { invoiceId: string; itemId: string; qtyChange: number }[];
} {
  type Row = InvoiceRecord & { businessId: string; key: string; shareToken: string | null; pdfs: PdfKeys };
  const rows: Row[] = [];
  const counters = new Map<string, number>();
  const movements: {
    businessId: string;
    invoiceId: string;
    itemId: string;
    qtyChange: number;
    reason: 'sale' | 'cancel';
  }[] = [];
  let next = 1;
  const newId = () => `f${(next++).toString(16).padStart(23, '0')}`;
  const strip = ({ businessId, key, shareToken, pdfs, ...rest }: Row): InvoiceRecord => structuredClone(rest);
  const noPdfs = (): PdfKeys => ({ en: null, hi: null, te: null });
  const find = (businessId: string, id: string) => rows.find((r) => r.businessId === businessId && r.id === id);
  return {
    movements,
    async list(businessId, query) {
      const q = query.q?.toLowerCase();
      const found = rows
        .filter((r) => r.businessId === businessId && (!query.status || r.status === query.status))
        .filter(
          (r) => !q || (r.number ?? '').toLowerCase().includes(q) || (r.customer?.name ?? '').toLowerCase().includes(q),
        )
        .reverse();
      const data = found.slice(query.offset, query.offset + query.limit).map(strip);
      return {
        data,
        nextOffset: found.length > query.offset + query.limit ? query.offset + query.limit : null,
      };
    },
    async get(businessId, id) {
      const found = find(businessId, id);
      return found ? strip(found) : null;
    },
    async createDraft(businessId, key, fields) {
      const first = rows.find((r) => r.businessId === businessId && r.key === key);
      if (first) return { invoice: strip(first), created: false };
      const row = {
        ...structuredClone(fields),
        id: newId(),
        businessId,
        key,
        status: 'draft' as const,
        number: null,
        financialYear: null,
        invoiceDate: null,
        seller: null,
        language: null,
        shareToken: null,
        pdfs: noPdfs(),
        createdAt: new Date(),
        issuedAt: null,
        cancelledAt: null,
        cancelReason: null,
      };
      rows.push(row);
      return { invoice: strip(row), created: true };
    },
    async saveDraft(businessId, id, fields) {
      const found = find(businessId, id);
      if (!found || found.status !== 'draft') return null;
      Object.assign(found, structuredClone(fields));
      return strip(found);
    },
    async issue(businessId, id, fields, now) {
      const found = find(businessId, id);
      if (!found || found.status !== 'draft') return null;
      const counterKey = `${businessId}/${fields.financialYear}`;
      const seq = (counters.get(counterKey) ?? 0) + 1;
      counters.set(counterKey, seq);
      const { prefix, ...rest } = fields;
      Object.assign(found, structuredClone(rest), {
        status: 'issued',
        number: invoiceNumber(prefix, fields.financialYear, seq),
        shareToken: newShareToken(),
        pdfs: noPdfs(),
        issuedAt: now,
      });
      for (const line of found.lines) {
        if (line.itemId && masters?.changeStock(businessId, line.itemId, -line.qty, true)) {
          movements.push({
            businessId,
            invoiceId: id,
            itemId: line.itemId,
            qtyChange: -line.qty,
            reason: 'sale',
          });
        }
      }
      return strip(found);
    },
    async cancel(businessId, id, reason, now) {
      const found = find(businessId, id);
      if (!found || found.status !== 'issued') return null;
      Object.assign(found, {
        status: 'cancelled',
        cancelledAt: now,
        cancelReason: reason,
        pdfs: noPdfs(),
      });
      for (const sale of movements.filter(
        (m) => m.businessId === businessId && m.invoiceId === id && m.reason === 'sale',
      )) {
        masters?.changeStock(businessId, sale.itemId, -sale.qtyChange, false);
        movements.push({
          ...sale,
          qtyChange: -sale.qtyChange,
          reason: 'cancel',
        });
      }
      return strip(found);
    },
    async share(businessId, id) {
      const found = find(businessId, id);
      if (!found || found.status === 'draft') return null;
      found.shareToken ??= newShareToken();
      return { token: found.shareToken, pdfs: { ...found.pdfs } };
    },
    async findByShareToken(token) {
      const found = rows.find((r) => r.shareToken === token && r.status !== 'draft');
      return found ? { businessId: found.businessId, invoice: strip(found), pdfs: { ...found.pdfs } } : null;
    },
    async setPdf(businessId, id, status, language, key) {
      const found = find(businessId, id);
      if (!found || found.status !== status) return false;
      found.pdfs[language] = key;
      return true;
    },
  };
}

/** PDF requests in memory, in the order they were asked for. */
export function memoryPdfQueue(): PdfQueue & { requests: (PdfJobData & { status: string })[] } {
  const requests: (PdfJobData & { status: string })[] = [];
  return {
    requests,
    async request(job) {
      requests.push(job);
    },
  };
}

/** Files in memory. */
export function memoryFiles(): FileStore & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  return {
    files,
    async put(key, body) {
      files.set(key, body);
    },
    async get(key) {
      return files.get(key) ?? null;
    },
  };
}

/** The PDF queue, file store and link address every test app needs. */
export const pdfDeps = () => ({
  pdfQueue: memoryPdfQueue(),
  files: memoryFiles(),
  publicBaseUrl: 'https://bills.test',
});
