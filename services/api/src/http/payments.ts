import { Router, type Request, type Response } from 'express';
import type { InvoiceStore } from '../data/invoices.js';
import type { LedgerStore } from '../data/ledger.js';
import type { MasterStore } from '../data/masters.js';
import { indiaDate } from '../domain/invoice.js';
import { indianDate, rupees } from '../render/format.js';
import { t } from '../render/strings.js';
import { requireUser, type AccountDeps } from './accounts.js';
import { sendError } from './errors.js';
import { idempotencyKeySchema, paymentSchema, shareSchema, udhaarSchema, voidSchema } from './invoice-validation.js';
import { invalid, recordId, requireBusiness, type WithBusiness } from './masters.js';

export type PaymentDeps = Pick<AccountDeps, 'verifier' | 'store' | 'rateLimit'> & {
  masters: MasterStore;
  invoices: InvoiceStore;
  ledger: LedgerStore;
  /** Address customer links start with, without a trailing slash (D14). */
  publicBaseUrl: string;
  now?: () => Date;
};

type Res = Response<unknown, WithBusiness>;

/** A statement lists at most this many bills, oldest first, so the WhatsApp message stays short. */
const STATEMENT_BILLS = 10;

/** Payments, adjustments, the udhaar ledger, the statement and the dashboard (F5, D15). */
export function paymentRoutes(deps: PaymentDeps): Router {
  const router = Router();
  const now = deps.now ?? (() => new Date());
  // Only these paths: the masters and invoice routers serve the rest of /customers and /invoices.
  router.use(
    [
      '/payments',
      '/ledger',
      '/invoices/:id/payments',
      '/customers/:id/ledger',
      '/customers/:id/statement',
      '/dashboard',
    ],
    requireUser(deps),
    requireBusiness(deps),
  );
  const businessId = (res: Res) => res.locals.business.id;

  const idempotencyKey = (req: Request, res: Response): string | null => {
    const key = idempotencyKeySchema.safeParse(req.get('idempotency-key'));
    if (key.success) return key.data;
    sendError(res, 400, 'validation_failed', 'Some fields are not valid', req.id, [
      { path: 'Idempotency-Key', message: key.error.issues[0]?.message ?? 'Missing' },
    ]);
    return null;
  };
  const futureDate = (req: Request, res: Response) =>
    sendError(res, 400, 'validation_failed', 'Some fields are not valid', req.id, [
      { path: 'date', message: 'The date is after today' },
    ]);

  router.post('/payments', async (req, res: Res) => {
    const key = idempotencyKey(req, res);
    if (!key) return;
    const body = paymentSchema.safeParse(req.body);
    if (!body.success) return invalid(req, res, body.error);
    if (body.data.date > indiaDate(now())) return futureDate(req, res);
    const result = await deps.ledger.record(businessId(res), key, body.data);
    if ('error' in result) {
      if (result.error === 'not_found') return sendError(res, 404, 'not_found', 'No such customer or bill', req.id);
      if (result.error === 'wrong_state') {
        return sendError(res, 409, 'invalid_state', 'Only an issued bill takes payments', req.id);
      }
      return sendError(res, 400, 'validation_failed', 'Some fields are not valid', req.id, [
        { path: 'amountPaise', message: 'This is more than is left to pay on the bill' },
      ]);
    }
    res.status(result.created ? 201 : 200).json(result.entry);
  });

  router.post('/ledger/:id/void', async (req, res: Res) => {
    const id = recordId(req, res);
    if (!id) return;
    const body = voidSchema.safeParse(req.body);
    if (!body.success) return invalid(req, res, body.error);
    const result = await deps.ledger.void(businessId(res), id, body.data.reason, now());
    if ('error' in result) {
      return result.error === 'not_found'
        ? sendError(res, 404, 'not_found', 'No such entry', req.id)
        : sendError(res, 409, 'invalid_state', 'The entry is already voided', req.id);
    }
    res.json(result);
  });

  router.get('/invoices/:id/payments', async (req, res: Res) => {
    const id = recordId(req, res);
    if (!id) return;
    const entries = await deps.ledger.invoiceEntries(businessId(res), id);
    if (!entries) return sendError(res, 404, 'not_found', 'No such invoice', req.id);
    res.json(entries);
  });

  router.get('/customers/:id/ledger', async (req, res: Res) => {
    const id = recordId(req, res);
    if (!id) return;
    const ledger = await deps.ledger.ledger(businessId(res), id);
    if (!ledger) return sendError(res, 404, 'not_found', 'No such customer', req.id);
    res.json(ledger);
  });

  router.post('/customers/:id/ledger', async (req, res: Res) => {
    const id = recordId(req, res);
    if (!id) return;
    const key = idempotencyKey(req, res);
    if (!key) return;
    const body = udhaarSchema.safeParse(req.body);
    if (!body.success) return invalid(req, res, body.error);
    if (body.data.date > indiaDate(now())) return futureDate(req, res);
    const result = await deps.ledger.addUdhaar(businessId(res), id, key, body.data);
    if ('error' in result) return sendError(res, 404, 'not_found', 'No such customer', req.id);
    res.status(result.created ? 201 : 200).json(result.entry);
  });

  router.post('/customers/:id/statement', async (req, res: Res) => {
    const id = recordId(req, res);
    if (!id) return;
    const body = shareSchema.safeParse(req.body);
    if (!body.success) return invalid(req, res, body.error);
    const customer = await deps.masters.getCustomer(businessId(res), id);
    const ledger = customer ? await deps.ledger.ledger(businessId(res), id) : null;
    if (!customer || !ledger) return sendError(res, 404, 'not_found', 'No such customer', req.id);
    const owed = ledger.entries.filter(
      (e) => (e.kind === 'bill' || e.kind === 'udhaar') && !e.voided && e.paidPaise < e.amountPaise,
    );
    const due = owed.reduce((sum, e) => sum + e.amountPaise - e.paidPaise, 0);
    if (due <= 0 || !ledger.oldestUnpaidDate) {
      return sendError(res, 409, 'nothing_due', 'The customer owes nothing', req.id);
    }
    const language = body.data.language ?? customer.language;
    const bills = owed.filter((e) => e.kind === 'bill').reverse();
    const lines: string[] = [];
    for (const bill of bills.slice(0, STATEMENT_BILLS)) {
      const info = await deps.invoices.share(businessId(res), bill.id);
      if (!info) continue;
      const url = `${deps.publicBaseUrl}/i/${info.token}?lang=${language}`;
      lines.push(`${bill.invoiceNumber ?? ''} - ${rupees(bill.amountPaise - bill.paidPaise)}: ${url}`);
    }
    if (bills.length > STATEMENT_BILLS) {
      lines.push(t(language, 'statementMore', { count: String(bills.length - STATEMENT_BILLS) }));
    }
    const message = [
      t(language, 'statementMessage', {
        shop: res.locals.business.name,
        amount: rupees(due),
        date: indianDate(ledger.oldestUnpaidDate),
      }),
      ...(lines.length > 0 ? ['', t(language, 'statementBills'), ...lines] : []),
    ].join('\n');
    const to = customer.whatsapp ? `91${customer.whatsapp}` : '';
    res.json({ language, message, whatsappUrl: `https://wa.me/${to}?text=${encodeURIComponent(message)}` });
  });

  router.get('/dashboard', async (req, res: Res) => {
    const today = indiaDate(now());
    const [figures, lowStockCount] = await Promise.all([
      deps.ledger.dashboard(businessId(res), today),
      deps.masters.countLowStock(businessId(res)),
    ]);
    res.json({ today, ...figures, lowStockCount });
  });

  return router;
}
