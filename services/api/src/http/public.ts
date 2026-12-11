import { Router, type Response } from 'express';
import { z } from 'zod';
import { LANGUAGES } from '../data/accounts.js';
import { pdfStateName, type InvoiceStore } from '../data/invoices.js';
import type { FileStore } from '../files/store.js';
import type { PdfQueue } from '../queue/queues.js';
import { fontBytes } from '../render/fonts.js';
import { isPrintable, renderInvoice, renderMessage } from '../render/invoice.js';
import type { Lang } from '../render/names.js';
import { t } from '../render/strings.js';
import type { RateLimiter } from './rate-limit.js';

/** What the customer opens from WhatsApp (D14): the bill page, its PDF and the page's fonts. No sign-in. */
export type PublicDeps = {
  invoices: InvoiceStore;
  files: FileStore;
  pdfQueue: PdfQueue;
  rateLimit: RateLimiter;
};

/** Requests per address per minute on the bill pages. */
const PAGE_LIMIT = 60;
const PAGE_WINDOW_SECONDS = 60;
/** How soon the "PDF being made" page asks again. */
const REFRESH_SECONDS = 5;

const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{32}$/);
const querySchema = z.object({ lang: z.enum(LANGUAGES).optional() });

/** A path or full address with any `/i/{token}` taken out, for logs (CLAUDE.md: no tokens in logs). */
export const hideLinkToken = (url: string): string => url.replace(/\/i\/[A-Za-z0-9_-]+/g, '/i/***');

/** No scripts, no outside requests, no framing, no referrer, not indexed. */
function secure(res: Response): void {
  res.setHeader(
    'content-security-policy',
    "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  );
  res.setHeader('x-robots-tag', 'noindex, nofollow');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('x-content-type-options', 'nosniff');
}

/** "INV/2026-27/0001" → "INV-2026-27-0001.pdf". */
const pdfFileName = (number: string): string => `${number.replace(/[^A-Za-z0-9-]+/g, '-')}.pdf`;

export function publicRoutes(deps: PublicDeps): Router {
  const router = Router();

  router.get('/assets/:file', (req, res) => {
    const data = fontBytes(req.params.file);
    if (!data) {
      res.status(404).type('text/plain').send('Not found');
      return;
    }
    res.setHeader('cache-control', 'public, max-age=31536000, immutable');
    res.setHeader('x-content-type-options', 'nosniff');
    res.type('font/woff2').send(data);
  });

  /** Checks the rate limit, token and language; sends the error page itself and returns null on a problem. */
  async function findBill(token: string, query: unknown, ip: string | undefined, res: Response) {
    secure(res);
    res.setHeader('cache-control', 'no-store');
    const parsed = querySchema.safeParse(query);
    const asked: Lang | undefined = parsed.success ? parsed.data.lang : undefined;
    const wait = await deps.rateLimit(`public:${ip ?? 'unknown'}`, PAGE_LIMIT, PAGE_WINDOW_SECONDS);
    if (wait > 0) {
      res.setHeader('retry-after', String(wait));
      res
        .status(429)
        .type('html')
        .send(renderMessage(asked ?? 'en', t(asked ?? 'en', 'tooMany')));
      return null;
    }
    const found = tokenSchema.safeParse(token).success ? await deps.invoices.findByShareToken(token) : null;
    if (!found || !isPrintable(found.invoice)) {
      res
        .status(404)
        .type('html')
        .send(renderMessage(asked ?? 'en', t(asked ?? 'en', 'notFound')));
      return null;
    }
    const lang: Lang = asked ?? found.invoice.language ?? 'en';
    const langQuery = asked ? `?lang=${asked}` : '';
    return { ...found, invoice: found.invoice, lang, langQuery };
  }

  router.get('/i/:token', async (req, res) => {
    const bill = await findBill(req.params.token, req.query, req.ip, res);
    if (!bill) return;
    const pdfUrl = `/i/${req.params.token}/pdf${bill.langQuery}`;
    res.type('html').send(renderInvoice(bill.invoice, bill.lang, { kind: 'page', pdfUrl }));
  });

  router.get('/i/:token/pdf', async (req, res) => {
    const bill = await findBill(req.params.token, req.query, req.ip, res);
    if (!bill) return;
    const key = bill.pdfs[bill.lang];
    const data = key ? await deps.files.get(key) : null;
    if (data) {
      res.setHeader('content-disposition', `attachment; filename="${pdfFileName(bill.invoice.number)}"`);
      res.type('application/pdf').send(Buffer.from(data));
      return;
    }
    await deps.pdfQueue.request({
      businessId: bill.businessId,
      invoiceId: bill.invoice.id,
      state: pdfStateName(bill.invoice),
      language: bill.lang,
    });
    res
      .status(202)
      .type('html')
      .send(
        renderMessage(bill.lang, t(bill.lang, 'preparing'), {
          refreshSeconds: REFRESH_SECONDS,
          backUrl: `/i/${req.params.token}${bill.langQuery}`,
        }),
      );
  });

  return router;
}
