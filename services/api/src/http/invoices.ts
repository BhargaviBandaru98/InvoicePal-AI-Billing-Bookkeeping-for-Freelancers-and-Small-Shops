import { Router, type Request, type Response } from 'express';
import type { BusinessRecord } from '../data/accounts.js';
import {
  pdfStateName,
  type DraftFields,
  type InvoiceRecord,
  type InvoiceStore,
  type PartyCustomer,
} from '../data/invoices.js';
import type { PdfQueue } from '../queue/queues.js';
import { indianDate, rupees } from '../render/format.js';
import { t } from '../render/strings.js';
import type { CustomerRecord, MasterStore } from '../data/masters.js';
import {
  docTypeFor,
  financialYear,
  indiaDate,
  invoiceTotals,
  InvoiceMathsError,
  lineAmounts,
  missingBuyerAddress,
  supplyFor,
} from '../domain/invoice.js';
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

export type InvoiceDeps = Pick<AccountDeps, 'verifier' | 'store'> & {
  masters: MasterStore;
  invoices: InvoiceStore;
  pdfQueue: PdfQueue;
  /** Address customer links start with, without a trailing slash (D14). */
  publicBaseUrl: string;
  /** The clock, so tests can pin the date. */
  now?: () => Date;
};

type Res = Response<unknown, WithBusiness>;

const snapshot = (c: CustomerRecord): PartyCustomer => ({
  name: c.name,
  gstin: c.gstin,
  stateCode: c.stateCode,
  address: c.address,
});

/**
 * Works out every line and the totals with the business's current GST type and the place of supply
 * (the customer's state, or the shop's own for a walk-in sale). Tax is never taken from the client.
 */
function buildDraft(
  business: BusinessRecord,
  input: DraftInput,
  customer: CustomerRecord | null,
): DraftFields | ErrorDetail[] {
  const placeOfSupply = customer?.stateCode ?? business.stateCode;
  const supply = supplyFor(business.gstType, business.stateCode, placeOfSupply);
  const errors: ErrorDetail[] = [];
  const lines = input.lines.flatMap((line, i) => {
    try {
      return [{ ...line, ...lineAmounts(line, supply) }];
    } catch (err) {
      if (!(err instanceof InvoiceMathsError)) throw err;
      errors.push(
        err.code === 'discount_too_large'
          ? {
              path: `lines.${i}.discount`,
              message: 'The discount is more than the line',
            }
          : {
              path: `lines.${i}.qty`,
              message: 'This line comes to more than Rs 100 crore',
            },
      );
      return [];
    }
  });
  if (errors.length > 0) return errors;
  return {
    docType: docTypeFor(business.gstType),
    dueDate: input.dueDate,
    customerId: customer?.id ?? null,
    customer: customer ? snapshot(customer) : null,
    placeOfSupply,
    interState: supply.interState,
    lines,
    totals: invoiceTotals(lines),
    notes: input.notes,
  };
}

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
    const draft = await deps.invoices.get(businessId(res), id);
    if (!draft) return sendError(res, 404, 'not_found', 'No such invoice', req.id);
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
        },
        prefix: business.invoicePrefix,
        // The customer's language, or the shop's bill language for a walk-in sale (FR-8.2).
        language: checked.customer?.language ?? business.language,
      },
      at,
    );
    if (!issued) return wrongState(req, res, null);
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
