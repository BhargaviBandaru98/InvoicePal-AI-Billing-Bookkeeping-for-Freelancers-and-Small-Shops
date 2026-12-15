// In-memory stand-ins for Firebase and MongoDB, for fast unit tests of the HTTP layer.
import type { Identity, TokenVerifier } from '../src/auth/verifier.js';
import { ERRORS_BEFORE_OFF, type AiUsage, type ProviderQuota } from '../src/ai/quota.js';
import { createAiRouter } from '../src/ai/router.js';
import { createSpeechRouter } from '../src/ai/speech.js';
import type { AiSettings } from '../src/worker/processors/capture.js';
import { PLAIN_STYLE, type AccountStore, type BusinessChange, type BusinessRecord, type SetupInput, type UserRecord } from '../src/data/accounts.js';
import type { Device, DeviceStore } from '../src/data/devices.js';
import type { ExpenseRecord, ExpenseStore } from '../src/data/expenses.js';
import { newShareToken, type InvoiceRecord, type InvoiceStore, type PdfKeys } from '../src/data/invoices.js';
import type { ReminderBill, ReminderStore } from '../src/data/reminders.js';
import type { ReminderRecord, ReminderSchedule } from '../src/domain/reminders.js';
import type { EntryKind, LedgerEntryRecord, LedgerStore, PaymentMode } from '../src/data/ledger.js';
import { applyLedger, billStatus } from '../src/domain/ledger.js';
import type { FileStore } from '../src/files/store.js';
import type {
  CaptureJobData,
  CaptureQueue,
  InsightsQueue,
  PdfJobData,
  PdfQueue,
  ReportJobData,
} from '../src/queue/queues.js';
import type { Explanation, ReportStore } from '../src/data/reports.js';
import type { SoldItem } from '../src/domain/reports.js';
import type { AgentRunInput, AgentRunStore } from '../src/data/agent-runs.js';
import type { CaptureRecord, CaptureStore } from '../src/data/captures.js';
import { SLOW_RUN_MS, type StaffRunDetail, type StaffStore } from '../src/data/staff.js';
import { stockChange, type CustomerRecord, type ItemRecord, type ListQuery, type MasterStore, type Page, type Unit } from '../src/data/masters.js';
import { invoiceNumber } from '../src/domain/invoice.js';
import type { AccountDeps } from '../src/http/accounts.js';
import type { RateLimiter } from '../src/http/rate-limit.js';
import { gstinCheckChar } from '../src/domain/gst.js';

/** Accepts tokens of the form "valid:<uid>"; anything else is rejected like a forged token. */
export const fakeVerifier: TokenVerifier = {
  async verify(token): Promise<Identity> {
    if (!token.startsWith('valid:')) throw new Error('invalid signature');
    const uid = token.slice('valid:'.length);
    return { uid, name: `Owner ${uid}`, email: `${uid}@example.com`, emailVerified: !uid.startsWith('unverified') };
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
        deletionDate: null,
      };
      users.set(user.id, user);
      return user;
    },
    async findBusiness(ownerId) {
      return businesses.get(ownerId) ?? null;
    },
    async getBusiness(businessId) {
      return [...businesses.values()].find((b) => b.id === businessId) ?? null;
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
    async updateBusiness(ownerId, fields: BusinessChange) {
      const current = businesses.get(ownerId);
      if (!current) return null;
      const updated = { ...fields, billStyle: fields.billStyle ?? current.billStyle, id: current.id };
      businesses.set(ownerId, updated);
      return updated;
    },
    async setDeletionDate(userId, date) {
      const user = users.get(userId);
      if (!user) throw new Error('user not found');
      user.deletionDate = date === null ? null : (user.deletionDate ?? date);
      return user;
    },
  };
}

export const noRateLimit: RateLimiter = async () => 0;

export const fakeAccounts = (overrides: Partial<AccountDeps> = {}): AccountDeps => ({
  verifier: fakeVerifier,
  store: memoryStore(),
  rateLimit: noRateLimit,
  staffEmails: new Set(),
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
  billPhone: '9876543210' as string | null,
  billLine: 'FSSAI 12345678901234' as string | null,
  invoicePrefix: 'INV',
  language: 'te',
  reminderDefaults: { enabled: true, daysFromDue: [-1, 0, 3, 7] },
  monthStartDay: 1,
  keepBills: 'eight_years', keepBillsYears: null,
  billStyle: PLAIN_STYLE,
  ownerPhone: '9876543210',
  appLanguage: 'te',
  acceptTerms: true,
});

/** The whole business record, as `PUT /business` takes it, with these fields changed. */
export const businessRecord = (fields: object = {}) => {
  const { ownerPhone, appLanguage, acceptTerms, ...record } = validSetup();
  return { ...record, ...fields };
};

/** In-memory customers and items, kept per business like the real store. */
/** Stock can be changed by the invoice fake, as Issue and Cancel do in MongoDB. */
export type MemoryMasters = MasterStore & {
  changeStock(businessId: string, itemId: string, delta: number, onlyTracked: boolean): boolean;
  setLedger(businessId: string, id: string, balancePaise: number, oldestUnpaidDate: string | null): boolean;
};

export function memoryMasters(): MemoryMasters {
  const customers: (CustomerRecord & { businessId: string })[] = [];
  const items: (ItemRecord & { businessId: string })[] = [];
  const stockKeys = new Set<string>();
  const isLow = (i: ItemRecord) => i.trackStock && i.lowStockAt !== null && i.stockQty <= i.lowStockAt;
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
      const customer = { ...fields, archived: false, id: newId(), balancePaise: 0, oldestUnpaidDate: null };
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
      const rows = query.lowStock ? items.filter(isLow) : items;
      return list(rows, businessId, query, (i, q) => [i.name, ...i.aliases].some((n) => n.toLowerCase().includes(q)));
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
    async adjustStock(businessId, id, idempotencyKey, adjustment) {
      const found = items.find((i) => i.businessId === businessId && i.id === id && i.trackStock);
      if (!found) return null;
      if (!stockKeys.has(`${businessId}:${idempotencyKey}`)) found.stockQty += stockChange(adjustment, found.stockQty);
      stockKeys.add(`${businessId}:${idempotencyKey}`);
      return strip(found);
    },
    async countLowStock(businessId) {
      return items.filter((i) => i.businessId === businessId && !i.archived && isLow(i)).length;
    },
    async namesForMatching(businessId) {
      const open = <T extends { businessId: string; archived: boolean }>(rows: T[]) =>
        rows.filter((r) => r.businessId === businessId && !r.archived);
      return {
        customers: open(customers).map((c) => ({ id: c.id, name: c.name })),
        items: open(items).map((i) => ({ id: i.id, name: i.name, aliases: [...i.aliases], unit: i.unit, ratePaise: i.ratePaise })),
      };
    },
    changeStock(businessId, itemId, delta, onlyTracked) {
      const found = items.find((i) => i.businessId === businessId && i.id === itemId);
      if (!found || (onlyTracked && !found.trackStock)) return false;
      found.stockQty += delta;
      return true;
    },
    setLedger(businessId, id, balancePaise, oldestUnpaidDate) {
      const found = customers.find((c) => c.businessId === businessId && c.id === id);
      if (!found) return false;
      Object.assign(found, { balancePaise, oldestUnpaidDate });
      return true;
    },
  };
}

export type InvoiceRow = InvoiceRecord & { businessId: string; key: string; shareToken: string | null; pdfs: PdfKeys };
export type MemoryInvoices = InvoiceStore & {
  movements: { invoiceId: string; itemId: string; qtyChange: number }[];
  rows: InvoiceRow[];
  /** Set by memoryLedger: applies a customer's ledger again after Issue or Cancel, as the MongoDB store does. */
  hooks: { applyLedger?: (businessId: string, customerId: string) => void };
};

/** Invoices in memory, with the same rules as the MongoDB store: state checks, numbering, stock. */
export function memoryInvoices(masters?: MemoryMasters): MemoryInvoices {
  type Row = InvoiceRow;
  const rows: Row[] = [];
  const hooks: MemoryInvoices['hooks'] = {};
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
    rows,
    hooks,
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
    async createDraft(businessId, key, fields, captureId) {
      const first = rows.find((r) => r.businessId === businessId && r.key === key);
      if (first) return { invoice: strip(first), created: false };
      const row = {
        ...structuredClone(fields),
        captureId: captureId ?? null,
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
        paidPaise: 0,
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
      if (found.customerId) hooks.applyLedger?.(businessId, found.customerId);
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
      if (found.customerId) hooks.applyLedger?.(businessId, found.customerId);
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
    async setPdf(businessId, id, state, language, key) {
      const found = find(businessId, id);
      if (!found || found.status !== state.status || found.paidPaise !== state.paidPaise) return false;
      found.pdfs[language] = key;
      return true;
    },
  };
}

/** PDF requests in memory, in the order they were asked for. */
export function memoryPdfQueue(): PdfQueue & { requests: (PdfJobData & { state: string })[]; reports: ReportJobData[] } {
  const requests: (PdfJobData & { state: string })[] = [];
  const reports: ReportJobData[] = [];
  return {
    requests,
    reports,
    async request(job) {
      requests.push(job);
    },
    async requestReport(job) {
      reports.push(job);
    },
  };
}

export function memoryInsightsQueue(): InsightsQueue & { requests: ReportJobData[] } {
  const requests: ReportJobData[] = [];
  return {
    requests,
    async explain(job) {
      requests.push(job);
    },
  };
}

const sum = <T>(rows: readonly T[], of: (row: T) => number) => rows.reduce((total, row) => total + of(row), 0);

/** The reports over the bills in memory, adding up as the MongoDB store does. */
export function memoryReports(invoices: MemoryInvoices): ReportStore {
  const texts = new Map<string, Explanation>();
  const sold = (businessId: string, from: string, to: string) =>
    invoices.rows.filter(
      (r) =>
        r.businessId === businessId &&
        r.status !== 'draft' &&
        r.status !== 'cancelled' &&
        r.invoiceDate !== null &&
        r.invoiceDate >= from &&
        r.invoiceDate <= to,
    );
  return {
    async sales(businessId, from, to) {
      const bills = sold(businessId, from, to);
      return {
        billCount: bills.length,
        taxablePaise: sum(bills, (b) => b.totals.taxablePaise),
        cgstPaise: sum(bills, (b) => b.totals.cgstPaise),
        sgstPaise: sum(bills, (b) => b.totals.sgstPaise),
        igstPaise: sum(bills, (b) => b.totals.igstPaise),
        taxed: bills.length === 0 ? null : bills.some((b) => b.docType === 'tax_invoice'),
      };
    },
    async soldItems(businessId, from, to) {
      const items = new Map<string, SoldItem<Unit>>();
      for (const line of sold(businessId, from, to).flatMap((b) => b.lines)) {
        const key = `${line.itemId ?? line.name.toLowerCase()}:${line.unit}`;
        const before = items.get(key) ?? { qty: 0, revenuePaise: 0 };
        items.set(key, {
          name: line.name,
          unit: line.unit,
          qty: before.qty + line.qty,
          revenuePaise: before.revenuePaise + line.taxablePaise,
        });
      }
      return [...items.values()];
    },
    async explanation(businessId, month, language) {
      return texts.get(`${businessId}:${month}:${language}`) ?? null;
    },
    async saveExplanation(businessId, month, language, explanation) {
      texts.set(`${businessId}:${month}:${language}`, explanation);
    },
  };
}

export function memoryCaptureQueue(): CaptureQueue & { requests: CaptureJobData[] } {
  const requests: CaptureJobData[] = [];
  return {
    requests,
    async request(job) {
      requests.push(job);
    },
  };
}

/** Captures in memory, kept per business like the real store; the clock moves updatedAt. */
export function memoryCaptures(clock: () => Date = () => new Date('2026-12-12T05:00:00Z')): CaptureStore & {
  rows: (CaptureRecord & { businessId: string; key: string })[];
} {
  const rows: (CaptureRecord & { businessId: string; key: string })[] = [];
  let next = 1;
  const strip = ({ businessId, key, ...rest }: (typeof rows)[number]): CaptureRecord => structuredClone(rest);
  const open = (businessId: string, id: string) =>
    rows.find((r) => r.businessId === businessId && r.id === id && (r.status === 'queued' || r.status === 'processing'));
  const change = async (businessId: string, id: string, fields: Partial<CaptureRecord>) => {
    const row = open(businessId, id);
    if (!row) return false;
    Object.assign(row, fields, { updatedAt: clock() });
    return true;
  };
  return {
    rows,
    async create(businessId, key, input) {
      const first = rows.find((r) => r.businessId === businessId && r.key === key);
      if (first) return { capture: strip(first), created: false };
      const at = clock();
      const row = {
        kind: input.kind,
        intent: input.intent,
        text: input.kind === 'text' ? input.text : null,
        fileKey: input.kind === 'text' ? null : input.fileKey,
        language: input.kind === 'audio' ? input.language : null,
        transcript: null,
        id: (0xc0000 + next++).toString(16).padStart(24, '0'),
        businessId,
        key,
        status: 'queued' as const,
        step: null,
        extraction: null,
        expense: null,
        sure: null,
        extractedBy: null,
        aiBusyUntil: null,
        invoiceId: null,
        flags: [],
        error: null,
        createdAt: at,
        updatedAt: at,
      };
      rows.push(row);
      return { capture: strip(row), created: true };
    },
    async get(businessId, id) {
      const row = rows.find((r) => r.businessId === businessId && r.id === id);
      return row ? strip(row) : null;
    },
    startStep: (businessId, id, step) => change(businessId, id, { status: 'processing', step }),
    saveExtraction: (businessId, id, extraction, sure, by) =>
      change(businessId, id, { extraction: structuredClone(extraction), sure, extractedBy: by, aiBusyUntil: null }),
    saveTranscript: (businessId, id, transcript) => change(businessId, id, { transcript, aiBusyUntil: null }),
    saveExpense: (businessId, id, expense, sure) =>
      change(businessId, id, { expense: structuredClone(expense), sure, extractedBy: 'ai', aiBusyUntil: null }),
    waitForAi: (businessId, id, until) => change(businessId, id, { aiBusyUntil: until }),
    saveDraft: (businessId, id, invoiceId, flags) => change(businessId, id, { invoiceId, flags: structuredClone(flags) }),
    finish: (businessId, id) => change(businessId, id, { status: 'ready', step: null, aiBusyUntil: null }),
    fail: (businessId, id, error) => change(businessId, id, { status: 'failed', step: null, aiBusyUntil: null, error }),
  };
}

/** Provider counters in memory, with the same rules as the Redis ones (D19). */
export function memoryProviderQuota(): ProviderQuota & { calls: Map<string, number>; coolUntil: Map<string, number> } {
  const calls = new Map<string, number>();
  const coolUntil = new Map<string, number>();
  const errors = new Map<string, number>();
  const off = new Set<string>();
  let now = 0;
  return {
    calls,
    coolUntil,
    async waitMs(provider, at) {
      now = at;
      if (off.has(provider.name)) return 'off';
      const cooling = Math.max(0, (coolUntil.get(provider.name) ?? 0) - at);
      return (calls.get(provider.name) ?? 0) >= provider.perDay ? Math.max(cooling, 3_600_000) : cooling;
    },
    async take(name) {
      calls.set(name, (calls.get(name) ?? 0) + 1);
    },
    async coolDown(name, ms) {
      coolUntil.set(name, now + ms);
    },
    async failed(name) {
      const count = (errors.get(name) ?? 0) + 1;
      errors.set(name, count);
      if (count >= ERRORS_BEFORE_OFF) off.add(name);
    },
    async succeeded(name) {
      errors.delete(name);
    },
  };
}

/** Each business's AI captures in memory, one day only. */
export function memoryAiUsage(): AiUsage {
  const used = new Map<string, Set<string>>();
  return {
    async claim(businessId, captureId, limit) {
      const set = used.get(businessId) ?? new Set<string>();
      used.set(businessId, set);
      if (set.has(captureId)) return true;
      if (set.size >= limit) return false;
      set.add(captureId);
      return true;
    },
    async used(businessId) {
      return used.get(businessId)?.size ?? 0;
    },
  };
}

/** No AI provider has a key: captures are read by our parser only. */
export const noAi = (): AiSettings => ({
  router: createAiRouter({ providers: [], quota: memoryProviderQuota() }),
  speech: createSpeechRouter({ providers: [], quota: memoryProviderQuota() }),
  usage: memoryAiUsage(),
  enabled: true,
  dailyLimit: 20,
});

/** Agent runs in memory. */
export function memoryRuns(): AgentRunStore & { runs: (AgentRunInput & { businessId: string })[] } {
  const runs: (AgentRunInput & { businessId: string })[] = [];
  return {
    runs,
    async record(businessId, run) {
      runs.push({ ...run, businessId });
    },
  };
}

/** Files in memory; signed links are recorded, not followed. */
export function memoryFiles(): FileStore & { files: Map<string, Uint8Array>; types: Map<string, string> } {
  const files = new Map<string, Uint8Array>();
  const types = new Map<string, string>();
  return {
    files,
    types,
    async put(key, body, contentType) {
      files.set(key, body);
      types.set(key, contentType);
    },
    async get(key) {
      return files.get(key) ?? null;
    },
    async head(key) {
      const body = files.get(key);
      return body ? { size: body.length, contentType: types.get(key) ?? null } : null;
    },
    async removeAll(prefix) {
      for (const key of [...files.keys()]) if (key.startsWith(prefix)) files.delete(key);
    },
    async signPut(key, contentType, size, expiresInSeconds) {
      return `https://files.test/${key}?type=${encodeURIComponent(contentType)}&size=${size}&expires=${expiresInSeconds}`;
    },
  };
}

/** The PDF queue, file store and link address every test app needs. */
export const pdfDeps = () => ({
  pdfQueue: memoryPdfQueue(),
  files: memoryFiles(),
  publicBaseUrl: 'https://bills.test',
});

type EntryRow = {
  id: string;
  businessId: string;
  key: string;
  customerId: string | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
  kind: EntryKind;
  date: string;
  amountPaise: number;
  paidPaise: number;
  mode: PaymentMode | null;
  note: string | null;
  voidReason: string | null;
  voided: boolean;
  createdAt: Date;
};

/** The ledger in memory, with the same rules as the MongoDB store (D15), wired to the invoice and customer fakes. */
export function memoryLedger(
  invoices: MemoryInvoices,
  masters: MemoryMasters,
  clock: () => Date = () => new Date(),
): LedgerStore {
  const entries: EntryRow[] = [];
  let next = 1;
  let ticks = 0;
  const newId = () => `e${(next++).toString(16).padStart(23, '0')}`;
  const open = (r: InvoiceRow) => r.status === 'issued' || r.status === 'partially_paid' || r.status === 'paid';
  const toRecord = (e: EntryRow): LedgerEntryRecord => ({
    id: e.id,
    kind: e.kind,
    date: e.date,
    amountPaise: e.amountPaise,
    paidPaise: e.kind === 'udhaar' ? e.paidPaise : 0,
    mode: e.mode,
    note: e.note,
    invoiceId: e.invoiceId,
    invoiceNumber: e.invoiceNumber,
    customerId: e.customerId,
    voided: e.voided,
    voidReason: e.voidReason,
    createdAt: e.createdAt,
  });
  const billRecord = (r: InvoiceRow): LedgerEntryRecord => ({
    id: r.id,
    kind: 'bill',
    date: r.invoiceDate ?? '',
    amountPaise: r.totals.totalPaise,
    paidPaise: r.paidPaise,
    mode: null,
    note: null,
    invoiceId: r.id,
    invoiceNumber: r.number,
    customerId: r.customerId,
    voided: r.status === 'cancelled',
    voidReason: r.status === 'cancelled' ? r.cancelReason : null,
    createdAt: r.issuedAt ?? new Date(0),
  });
  const debt = (e: LedgerEntryRecord) => ({
    id: e.id,
    date: e.date,
    order: e.createdAt.getTime(),
    amountPaise: e.amountPaise,
  });
  const credit = (e: LedgerEntryRecord) => ({ ...debt(e), invoiceId: e.invoiceId });

  function apply(businessId: string, group: { customerId: string } | { walkInInvoiceId: string }) {
    const bills = invoices.rows.filter(
      (r) =>
        r.businessId === businessId &&
        open(r) &&
        ('customerId' in group ? r.customerId === group.customerId : r.id === group.walkInInvoiceId && !r.customerId),
    );
    const live = entries.filter(
      (e) =>
        e.businessId === businessId &&
        !e.voided &&
        ('customerId' in group
          ? e.customerId === group.customerId
          : e.invoiceId === group.walkInInvoiceId && !e.customerId),
    );
    const applied = applyLedger(
      [...bills.map(billRecord), ...live.filter((e) => e.kind === 'udhaar').map(toRecord)].map(debt),
      live
        .filter((e) => e.kind !== 'udhaar')
        .map(toRecord)
        .map(credit),
    );
    for (const bill of bills) {
      const paid = applied.paid.get(bill.id) ?? 0;
      const status = billStatus(bill.totals.totalPaise, paid);
      if (paid === bill.paidPaise && status === bill.status) continue;
      Object.assign(bill, { paidPaise: paid, status, pdfs: { en: null, hi: null, te: null } });
    }
    for (const e of live) if (e.kind === 'udhaar') e.paidPaise = applied.paid.get(e.id) ?? 0;
    if ('customerId' in group) {
      masters.setLedger(businessId, group.customerId, applied.balancePaise, applied.oldestUnpaidDate);
    }
  }
  invoices.hooks.applyLedger = (businessId, customerId) => apply(businessId, { customerId });

  const add = (row: Omit<EntryRow, 'id' | 'createdAt'>) => {
    // createdAt orders entries of the same date, as MongoDB's timestamps do; ticks keep it unique.
    const entry = { ...row, id: newId(), createdAt: new Date(clock().getTime() + ticks++) };
    entries.push(entry);
    return entry;
  };
  const earlier = (businessId: string, key: string) =>
    entries.find((e) => e.businessId === businessId && e.key === key);

  return {
    async record(businessId, key, input) {
      const first = earlier(businessId, key);
      if (first) return { entry: toRecord(first), created: false };
      let customerId = input.customerId;
      let invoiceNumber: string | null = null;
      if (input.invoiceId) {
        const bill = invoices.rows.find((r) => r.businessId === businessId && r.id === input.invoiceId);
        if (!bill) return { error: 'not_found' };
        if (!open(bill)) return { error: 'wrong_state' };
        if (input.amountPaise > bill.totals.totalPaise - bill.paidPaise) return { error: 'too_much' };
        customerId = bill.customerId;
        invoiceNumber = bill.number;
      } else if (!customerId || !(await masters.getCustomer(businessId, customerId))) {
        return { error: 'not_found' };
      }
      const entry = add({
        businessId,
        key,
        customerId,
        invoiceId: input.invoiceId,
        invoiceNumber,
        kind: input.kind,
        date: input.date,
        amountPaise: input.amountPaise,
        paidPaise: 0,
        mode: input.kind === 'payment' ? input.mode : null,
        note: input.note,
        voided: false,
        voidReason: null,
      });
      apply(businessId, customerId ? { customerId } : { walkInInvoiceId: input.invoiceId ?? '' });
      return { entry: toRecord(entry), created: true };
    },
    async addUdhaar(businessId, customerId, key, input) {
      const first = earlier(businessId, key);
      if (first) return { entry: toRecord(first), created: false };
      if (!(await masters.getCustomer(businessId, customerId))) return { error: 'not_found' };
      const entry = add({
        businessId,
        key,
        customerId,
        invoiceId: null,
        invoiceNumber: null,
        kind: 'udhaar',
        date: input.date,
        amountPaise: input.amountPaise,
        paidPaise: 0,
        mode: null,
        note: input.note,
        voided: false,
        voidReason: null,
      });
      apply(businessId, { customerId });
      return { entry: toRecord(entry), created: true };
    },
    async void(businessId, id, reason) {
      const found = entries.find((e) => e.businessId === businessId && e.id === id);
      if (!found) return { error: 'not_found' };
      if (found.voided) return { error: 'already_voided' };
      Object.assign(found, { voided: true, voidReason: reason });
      apply(
        businessId,
        found.customerId ? { customerId: found.customerId } : { walkInInvoiceId: found.invoiceId ?? '' },
      );
      return toRecord(found);
    },
    async ledger(businessId, customerId) {
      if (!(await masters.getCustomer(businessId, customerId))) return null;
      const all = [
        ...invoices.rows
          .filter((r) => r.businessId === businessId && r.customerId === customerId && r.status !== 'draft')
          .map(billRecord),
        ...entries.filter((e) => e.businessId === businessId && e.customerId === customerId).map(toRecord),
      ];
      const live = all.filter((e) => !e.voided);
      const applied = applyLedger(
        live.filter((e) => e.kind === 'bill' || e.kind === 'udhaar').map(debt),
        live.filter((e) => e.kind === 'payment' || e.kind === 'adjustment').map(credit),
      );
      all.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.getTime() - a.createdAt.getTime());
      return {
        customerId,
        balancePaise: applied.balancePaise,
        advancePaise: applied.advancePaise,
        oldestUnpaidDate: applied.oldestUnpaidDate,
        entries: all,
      };
    },
    async invoiceEntries(businessId, invoiceId) {
      if (!invoices.rows.some((r) => r.businessId === businessId && r.id === invoiceId)) return null;
      return entries
        .filter((e) => e.businessId === businessId && e.invoiceId === invoiceId)
        .reverse()
        .map(toRecord);
    },
    async entries(businessId) {
      return entries.filter((e) => e.businessId === businessId).map(toRecord);
    },
    async dashboard(businessId, today) {
      const mine = invoices.rows.filter((r) => r.businessId === businessId);
      const unpaid = mine.filter((r) => r.status === 'issued' || r.status === 'partially_paid');
      const left = (r: InvoiceRow) => r.totals.totalPaise - r.paidPaise;
      const sales = mine.filter((r) => open(r) && r.invoiceDate === today);
      const overdue = unpaid.filter((r) => r.dueDate < today);
      const udhaar = entries.filter((e) => e.businessId === businessId && e.kind === 'udhaar' && !e.voided);
      return {
        todaySalesPaise: sales.reduce((sum, r) => sum + r.totals.totalPaise, 0),
        todayBillCount: sales.length,
        receivablePaise:
          unpaid.reduce((sum, r) => sum + left(r), 0) + udhaar.reduce((sum, e) => sum + e.amountPaise - e.paidPaise, 0),
        overduePaise: overdue.reduce((sum, r) => sum + left(r), 0),
        overdueBillCount: overdue.length,
      };
    },
  };
}

/** Reminders in memory, with the same rules as the MongoDB store (D25), reading the invoice and customer fakes. */
export function memoryReminders(invoices: MemoryInvoices, masters: MemoryMasters): ReminderStore {
  const own = new Map<string, ReminderSchedule | null>();
  const records = new Map<string, ReminderRecord[]>();
  const unpaid = (r: InvoiceRow) => (r.status === 'issued' || r.status === 'partially_paid') && r.customerId !== null;
  const find = (businessId: string, id: string) =>
    invoices.rows.find((r) => r.businessId === businessId && r.id === id);
  const toBill = async (r: InvoiceRow): Promise<ReminderBill> => {
    const customer = r.customerId ? await masters.getCustomer(r.businessId, r.customerId) : null;
    return {
      id: r.id,
      status: r.status,
      number: r.number,
      invoiceDate: r.invoiceDate,
      dueDate: r.dueDate,
      language: r.language,
      totalPaise: r.totals.totalPaise,
      paidPaise: r.paidPaise,
      own: own.get(r.id) ?? null,
      customer,
      records: records.get(r.id) ?? [],
    };
  };
  return {
    async unpaidBills(businessId) {
      const bills = invoices.rows.filter((r) => r.businessId === businessId && unpaid(r));
      return Promise.all(bills.toSorted((a, b) => a.dueDate.localeCompare(b.dueDate)).map(toBill));
    },
    async bill(businessId, invoiceId) {
      const found = find(businessId, invoiceId);
      return found ? toBill(found) : null;
    },
    async setSchedule(businessId, invoiceId, schedule) {
      const found = find(businessId, invoiceId);
      if (!found || !unpaid(found)) return false;
      own.set(invoiceId, schedule);
      return true;
    },
    async record(_businessId, invoiceId, record) {
      const rows = records.get(invoiceId) ?? [];
      if (!rows.some((r) => r.daysFromDue === record.daysFromDue)) records.set(invoiceId, [...rows, record]);
    },
  };
}

export function memoryDevices(): DeviceStore & { rows: (Device & { businessId: string })[] } {
  const store = {
    rows: [] as (Device & { businessId: string })[],
    async save(businessId: string, device: Device) {
      store.rows = [...store.rows.filter((r) => r.installationId !== device.installationId), { businessId, ...device }];
    },
    async ofBusiness(businessId: string) {
      return store.rows
        .filter((r) => r.businessId === businessId)
        .map(({ installationId, language }) => ({ installationId, language }));
    },
    async remove(businessId: string, ids: string[]) {
      store.rows = store.rows.filter((r) => r.businessId !== businessId || !ids.includes(r.installationId));
    },
    async businessIds() {
      return [...new Set(store.rows.map((r) => r.businessId))];
    },
  };
  return store;
}

/** Expenses in memory; `saved` orders them by when they were saved last, as updatedAt does in MongoDB. */
export function memoryExpenses(masters?: Pick<MasterStore, 'adjustStock'>): ExpenseStore {
  let moves = 0;
  // Takes out what a purchase put in and puts in its lines now, through the masters' own stock (D39).
  const restock = async (businessId: string, before: ExpenseRecord['stockLines'], after: ExpenseRecord['stockLines']) => {
    for (const l of before) await masters?.adjustStock(businessId, l.itemId, `purchase-${++moves}`, { action: 'add', qty: -l.qty });
    for (const l of after) await masters?.adjustStock(businessId, l.itemId, `purchase-${++moves}`, { action: 'add', qty: l.qty });
  };
  type Row = ExpenseRecord & { businessId: string; key: string; saved: number };
  const rows: Row[] = [];
  let saves = 0;
  const strip = ({ businessId: _b, key: _k, saved: _s, ...expense }: Row): ExpenseRecord => expense;
  const find = (businessId: string, id: string) => rows.find((r) => r.businessId === businessId && r.id === id);
  return {
    async create(businessId, key, fields) {
      const first = rows.find((r) => r.businessId === businessId && r.key === key);
      if (first) return { expense: strip(first), created: false };
      const row = { ...fields, businessId, key, id: (++saves).toString(16).padStart(24, 'e'), saved: saves };
      rows.push(row);
      await restock(businessId, [], row.stockLines);
      return { expense: strip(row), created: true };
    },
    async get(businessId, id) {
      const row = find(businessId, id);
      return row ? strip(row) : null;
    },
    async save(businessId, id, fields) {
      const row = find(businessId, id);
      if (!row) return null;
      const stockLines = fields.stockLines ?? row.stockLines;
      await restock(businessId, row.stockLines, stockLines);
      return strip(Object.assign(row, fields, { stockLines, saved: ++saves }));
    },
    async remove(businessId, id) {
      const row = find(businessId, id);
      if (row) {
        rows.splice(rows.indexOf(row), 1);
        await restock(businessId, row.stockLines, []);
      }
      return row !== undefined;
    },
    async between(businessId, from, to) {
      return rows
        .filter((r) => r.businessId === businessId && r.date >= from && r.date <= to)
        .toReversed()
        .sort((a, b) => b.date.localeCompare(a.date))
        .map(strip);
    },
    async vendors(businessId) {
      const last = new Map<string, Row>();
      for (const r of rows.filter((x) => x.businessId === businessId).sort((a, b) => b.saved - a.saved)) {
        const name = r.vendor?.toLowerCase();
        if (name && !last.has(name)) last.set(name, r);
      }
      return [...last.values()].map((r) => ({ name: r.vendor ?? '', category: r.category, ownCategory: r.ownCategory }));
    },
    async ownCategories(businessId) {
      const names = rows.filter((r) => r.businessId === businessId).flatMap((r) => r.ownCategory ?? []);
      return [...new Set(names)].sort((a, b) => a.localeCompare(b));
    },
  };
}

/** Customers, invoices and the ledger in memory, wired together as the MongoDB stores are. */
export function memoryStores(clock?: () => Date) {
  const masters = memoryMasters();
  const invoices = memoryInvoices(masters);
  const ledger = memoryLedger(invoices, masters, clock);
  return {
    masters,
    invoices,
    ledger,
    reminders: memoryReminders(invoices, masters),
    devices: memoryDevices(),
    expenses: memoryExpenses(masters),
    captures: memoryCaptures(clock),
    reports: memoryReports(invoices),
    insightsQueue: memoryInsightsQueue(),
    captureQueue: memoryCaptureQueue(),
    ai: { enabled: true, dailyLimit: 20, usage: memoryAiUsage() },
    staff: memoryStaff(),
  };
}

/** Whole runs in memory for the staff routes, newest first; the tries of each are in order. */
export function memoryStaff(): StaffStore & { details: StaffRunDetail[] } {
  const details: StaffRunDetail[] = [];
  return {
    details,
    async listRuns({ show, q, limit, offset }) {
      const rows = details
        .flatMap((d) => d.runs.toReversed())
        .filter((r) => show === 'all' || (show === 'failed' ? r.error !== null : r.durationMs >= SLOW_RUN_MS))
        .filter((r) => !q || (r.businessName ?? '').toLowerCase().includes(q.toLowerCase()));
      const data = rows.slice(offset, offset + limit).map(({ output: _left, ...run }) => run);
      return { data, nextOffset: rows.length > offset + limit ? offset + limit : null };
    },
    async openRun(id) {
      return details.find((d) => d.runs.some((r) => r.id === id)) ?? null;
    },
  };
}
