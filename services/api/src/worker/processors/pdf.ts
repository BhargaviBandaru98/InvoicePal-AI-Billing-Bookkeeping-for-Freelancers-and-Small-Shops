import type { Job } from 'bullmq';
import { pdfKey, type InvoiceStore } from '../../data/invoices.js';
import type { FileStore } from '../../files/store.js';
import type { PdfJobData } from '../../queue/queues.js';
import { isPrintable, renderInvoice } from '../../render/invoice.js';
import type { PdfMaker } from '../pdf.js';

export type PdfDeps = { invoices: InvoiceStore; files: FileStore; maker: PdfMaker };

export type PdfResult = { key: string } | { skipped: 'not_found' | 'draft' | 'status_changed' };

/** Makes and stores one bill's PDF in one language, for the status the bill has now. */
export function pdfProcessor(deps: PdfDeps) {
  return async (job: Job<PdfJobData>): Promise<PdfResult> => {
    const { businessId, invoiceId, language } = job.data;
    const invoice = await deps.invoices.get(businessId, invoiceId);
    if (!invoice) return { skipped: 'not_found' };
    if (!isPrintable(invoice)) return { skipped: 'draft' };
    const key = pdfKey(businessId, invoiceId, invoice.status, language);
    const pdf = await deps.maker.make(renderInvoice(invoice, language, { kind: 'pdf' }));
    await deps.files.put(key, pdf, 'application/pdf');
    // If the bill was cancelled meanwhile, this PDF is not recorded; the cancel asked for a new one.
    const saved = await deps.invoices.setPdf(businessId, invoiceId, invoice.status, language, key);
    return saved ? { key } : { skipped: 'status_changed' };
  };
}
