import { Router, type Request, type Response } from 'express';
import { pdfStateName, type InvoiceRecord, type InvoiceStore } from '../data/invoices.js';
import { PAYMENT_MODES, type LedgerStore } from '../data/ledger.js';
import type { PdfQueue } from '../queue/queues.js';
import { z } from 'zod';
import { indianDate, rupees } from '../render/format.js';
import { t } from '../render/strings.js';
import type { CustomerRecord, MasterStore } from '../data/masters.js';
import { buildDraft } from '../domain/draft.js';
import { financialYear, indiaDate, missingBuyerAddress } from '../domain/invoice.js';
import { requireUser, type AccountDeps } from './accounts.js';
import { sendError, type ErrorDetail } from './errors.js';
import {
  cancelSchema,
  draftSchema,
  idempotencyKeySchema,
  invoiceListSchema,
  shareSchema,
  type DraftInput,
} from './invoice-validation.js';
import { invalid, recordId, requireBusiness, type WithBusiness } from './masters.js';

export type InvoiceDeps = Pick<AccountDeps, 'verifier' | 'store' | 'rateLimit'> & {
  masters: MasterStore;
  invoices: InvoiceStore;
  pdfQueue: PdfQueue;
  ledger: Pick<LedgerStore, 'record'>;
  /** Address customer links start with, without a trailing slash (D14). */
  publicBaseUrl: string;
  /** The clock, so tests can pin the date. */
  now?: () => Date;
};

type Res = Response<unknown, WithBusiness>;

/** Mirrors IssueOptions in packages/contract/openapi.yaml (D40). */
const issueOptionsSchema = z
  .strictObject({ paidNow: z.strictObject({ mode: z.enum(PAYMENT_MODES) }).nullable().optional() })
  .optional();

export function invoiceRoutes(deps: InvoiceDeps): Router {
  const router = Router();
  const now = deps.now ?? (() => new Date());
  router.use('/invoices', requireUser(deps), requireBusiness(deps));
  const businessId = (res: Res) => res.locals.business.id;
  const badFields = (req: Request, res: Response, details: ErrorDetail[]) =>
    sendError(res, 400, 'validation_failed', 'Some fields are not valid', req.id, details);
  const wrongState = (req: Request, res: Response, invoice: InvoiceRecord | null) =>
    sendError(res, 409, 'invalid_state', `The invoice is ${invoice?.status ?? 'no longer in that state'}`, req.id);

  /**
   * The customer and items a draft names must be this business's. An archived customer is refused
   * unless the draft already had them; archived items stay allowed so an old draft can still be issued.
   */
  async function checkRecords(res: Res, input: DraftInput, current: InvoiceRecord | null) {
    const errors: ErrorDetail[] = [];
    let customer: CustomerRecord | null = null;
    if (input.customerId) {
      customer = await deps.masters.getCustomer(businessId(res), input.customerId);
      if (!customer) errors.push({ path: 'customerId', message: 'No such customer' });
      else if (customer.archived && current?.customerId !== customer.id) {
        errors.push({
          path: 'customerId',
          message: 'This customer is archived',
        });
      }
    }
    const itemIds = [...new Set(input.lines.flatMap((l) => (l.itemId ? [l.itemId] : [])))];
    const found = await Promise.all(itemIds.map((id) => deps.masters.getItem(businessId(res), id)));
    const missing = new Set(itemIds.filter((_, i) => !found[i]));
    input.lines.forEach((l, i) => {
      if (l.itemId && missing.has(l.itemId)) errors.push({ path: `lines.${i}.itemId`, message: 'No such item' });
    });
    return { customer, errors };
  }

  router.get('/invoices', async (req, res: Res) => {
    const query = invoiceListSchema.safeParse(req.query);
    if (!query.success) return invalid(req, res, query.error);
    res.json(await deps.invoices.list(businessId(res), query.data));
  });

  router.post('/invoices', async (req, res: Res) => {
    const key = idempotencyKeySchema.safeParse(req.get('idempotency-key'));
    if (!key.success)
      return badFields(req, res, [
        {
          path: 'Idempotency-Key',
          message: key.error.issues[0]?.message ?? 'Missing',
        },
      ]);
    const body = draftSchema.safeParse(req.body);
    if (!body.success) return invalid(req, res, body.error);
    const { customer, errors } = await checkRecords(res, body.data, null);
    if (errors.length > 0) return badFields(req, res, errors);
    const fields = buildDraft(res.locals.business, body.data, customer);
    if (Array.isArray(fields)) return badFields(req, res, fields);
    const { invoice, created } = await deps.invoices.createDraft(businessId(res), key.data, fields);
    res.status(created ? 201 : 200).json(invoice);
  });

  router.get('/invoices/:id', async (req, res: Res) => {
    const id = recordId(req, res);
    if (!id) return;
    const invoice = await deps.invoices.get(businessId(res), id);
    if (!invoice) return sendError(res, 404, 'not_found', 'No such invoice', req.id);
    res.json(invoice);
  });

  router.put('/invoices/:id', async (req, res: Res) => {
    const id = recordId(req, res);
    if (!id) return;
    const current = await deps.invoices.get(businessId(res), id);
    if (!current) return sendError(res, 404, 'not_found', 'No such invoice', req.id);
    if (current.status !== 'draft') return wrongState(req, res, current);
    const body = draftSchema.safeParse(req.body);
    if (!body.success) return invalid(req, res, body.error);
    const { customer, errors } = await checkRecords(res, body.data, current);
    if (errors.length > 0) return badFields(req, res, errors);
    const fields = buildDraft(res.locals.business, body.data, customer);
    if (Array.isArray(fields)) return badFields(req, res, fields);
    const saved = await deps.invoices.saveDraft(businessId(res), id, fields);
    if (!saved) return wrongState(req, res, null);
    res.json(saved);
  });

  router.post('/invoices/:id/issue', async (req, res: Res) => {
    const id = recordId(req, res);
    if (!id) return;
    const options = issueOptionsSchema.safeParse(req.body ?? undefined);
    if (!options.success) return invalid(req, res, options.error);
    const paidNow = options.data?.paidNow ?? null;
    const draft = await deps.invoices.get(businessId(res), id);
    if (!draft) return sendError(res, 404, 'not_found', 'No such invoice', req.id);
    /** Records the whole bill as paid now, once (D40), and asks for the PDF that shows it. */
    const payNow = async (bill: InvoiceRecord, mode: (typeof PAYMENT_MODES)[number], date: string) => {
      const due = bill.totals.totalPaise - bill.paidPaise;
      if (due > 0) {
        await deps.ledger.record(businessId(res), `paid-now-${bill.id}`, {
          customerId: bill.customerId,
          invoiceId: bill.id,
          kind: 'payment',
          amountPaise: due,
          date,
          mode,
          note: null,
        });
      }
      const after = (await deps.invoices.get(businessId(res), bill.id)) ?? bill;
      if (after.language) {
        await deps.pdfQueue.request({
          businessId: businessId(res),
          invoiceId: after.id,
          state: pdfStateName(after),
          language: after.language,
        });
      }
      return after;
    };
    // Sent again after the bill was issued but before its payment was recorded: record the payment only.
    if (paidNow && draft.status === 'issued' && draft.paidPaise === 0 && draft.invoiceDate) {
      return res.json(await payNow(draft, paidNow.mode, draft.invoiceDate));
    }
    if (draft.status !== 'draft') return wrongState(req, res, draft);

    const at = now();
    const invoiceDate = indiaDate(at);
    const errors: ErrorDetail[] = [];
    if (draft.lines.length === 0) errors.push({ path: 'lines', message: 'Add at least one line' });
    if (draft.dueDate < invoiceDate) errors.push({ path: 'dueDate', message: 'The due date is before today' });
    // Fresh copies of the customer and business at issue time (FR-3.4); tax worked out again with them.
    const input: DraftInput = {
      customerId: draft.customerId,
      dueDate: draft.dueDate,
      notes: draft.notes,
      lines: draft.lines.map((l) => ({
        itemId: l.itemId,
        name: l.name,
        hsnSac: l.hsnSac,
        unit: l.unit,
        qty: l.qty,
        ratePaise: l.ratePaise,
        rateIncludesTax: l.rateIncludesTax,
        gstRate: l.gstRate,
        discount: l.discount,
      })),
    };
    const checked = await checkRecords(res, input, draft);
    errors.push(...checked.errors);
    // Udhaar is kept, and reminded, by customer (D40): money owed by nobody cannot be asked for.
    if (!paidNow && !input.customerId) {
      errors.push({ path: 'customerId', message: 'A walk-in bill is paid in full now; for udhaar choose a customer' });
    } else if (!paidNow && checked.customer && !checked.customer.whatsapp) {
      errors.push({ path: 'customerWhatsapp', message: "For udhaar, add the customer's WhatsApp number" });
    }
    if (errors.length > 0) return badFields(req, res, errors);
    const business = res.locals.business;
    const fields = buildDraft(business, input, checked.customer);
    if (Array.isArray(fields)) return badFields(req, res, fields);
    if (missingBuyerAddress(fields.docType, fields.totals.taxablePaise, fields.customer)) {
      return badFields(req, res, [
        {
          path: 'customerId',
          message: 'From Rs 50,000 taxable value, choose a customer with an address or a GSTIN',
        },
      ]);
    }

    const issued = await deps.invoices.issue(
      businessId(res),
      id,
      {
        ...fields,
        invoiceDate,
        financialYear: financialYear(invoiceDate),
        seller: {
          name: business.name,
          address: business.address,
          stateCode: business.stateCode,
          gstType: business.gstType,
          gstin: business.gstin,
          phone: business.billPhone,
          line: business.billLine,
          style: business.billStyle,
        },
        prefix: business.invoicePrefix,
        // The customer's language, or the shop's bill language for a walk-in sale (FR-8.2).
        language: checked.customer?.language ?? business.language,
      },
      at,
    );
    if (!issued) return wrongState(req, res, null);
    if (paidNow) return res.json(await payNow(issued, paidNow.mode, invoiceDate));
    if (issued.language) {
      await deps.pdfQueue.request({
        businessId: businessId(res),
        invoiceId: issued.id,
        state: pdfStateName(issued),
        language: issued.language,
      });
    }
    res.json(issued);
  });

  router.post('/invoices/:id/cancel', async (req, res: Res) => {
    const id = recordId(req, res);
    if (!id) return;
    const body = cancelSchema.safeParse(req.body);
    if (!body.success) return invalid(req, res, body.error);
    const current = await deps.invoices.get(businessId(res), id);
    if (!current) return sendError(res, 404, 'not_found', 'No such invoice', req.id);
    if (current.status === 'partially_paid' || current.status === 'paid') {
      return sendError(res, 409, 'has_payments', 'Void the payments on this bill first', req.id);
    }
    if (current.status !== 'issued') return wrongState(req, res, current);
    const cancelled = await deps.invoices.cancel(businessId(res), id, body.data.reason, now());
    if (!cancelled) return wrongState(req, res, null);
    // The link keeps working; its PDF is made again with the Cancelled stamp.
    if (cancelled.language) {
      await deps.pdfQueue.request({
        businessId: businessId(res),
        invoiceId: cancelled.id,
        state: pdfStateName(cancelled),
        language: cancelled.language,
      });
    }
    res.json(cancelled);
  });

  router.post('/invoices/:id/share', async (req, res: Res) => {
    const id = recordId(req, res);
    if (!id) return;
    const body = shareSchema.safeParse(req.body);
    if (!body.success) return invalid(req, res, body.error);
    const invoice = await deps.invoices.get(businessId(res), id);
    if (!invoice) return sendError(res, 404, 'not_found', 'No such invoice', req.id);
    if (invoice.status === 'draft' || invoice.status === 'cancelled' || !invoice.number || !invoice.language) {
      return wrongState(req, res, invoice);
    }
    const info = await deps.invoices.share(businessId(res), id);
    if (!info) return wrongState(req, res, null);
    const language = body.data.language ?? invoice.language;
    if (!info.pdfs[language]) {
      await deps.pdfQueue.request({
        businessId: businessId(res),
        invoiceId: id,
        state: pdfStateName(invoice),
        language,
      });
    }
    const url = `${deps.publicBaseUrl}/i/${info.token}${language === invoice.language ? '' : `?lang=${language}`}`;
    const message = t(language, 'shareMessage', {
      shop: res.locals.business.name,
      number: invoice.number,
      amount: rupees(invoice.totals.totalPaise),
      date: indianDate(invoice.dueDate),
      url,
    });
    const customer = invoice.customerId ? await deps.masters.getCustomer(businessId(res), invoice.customerId) : null;
    const to = customer?.whatsapp ? `91${customer.whatsapp}` : '';
    const whatsappUrl = `https://wa.me/${to}?text=${encodeURIComponent(message)}`;
    res.json({ url, language, message, whatsappUrl });
  });

  return router;
}
