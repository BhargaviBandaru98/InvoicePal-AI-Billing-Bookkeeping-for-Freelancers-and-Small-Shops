import { randomUUID } from 'node:crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { INSIGHTS_PROMPT_VERSION } from '../agents/insights/prompt.js';
import { LANGUAGES } from '../data/accounts.js';
import type { ExpenseStore } from '../data/expenses.js';
import { figuresKey, readExplained, readMonth, type Explained, type Explanation, type ReportStore } from '../data/reports.js';
import { indiaDate } from '../domain/invoice.js';
import { isEmptyMonth, mondayOf, monthOfDay, periodOf, topSellers } from '../domain/reports.js';
import type { FileStore } from '../files/store.js';
import type { InsightsQueue, PdfQueue } from '../queue/queues.js';
import { REPORT_FORMATS, reportCsv, reportPdfKey } from '../render/report.js';
import { requireUser, type AccountDeps } from './accounts.js';
import type { AiUsageDeps } from './captures.js';
import { sendError } from './errors.js';
import { monthSchema } from './expense-validation.js';
import { invalid, requireBusiness, type WithBusiness } from './masters.js';

export type ReportDeps = Pick<AccountDeps, 'verifier' | 'store' | 'rateLimit'> & {
  reports: ReportStore;
  expenses: ExpenseStore;
  files: FileStore;
  pdfQueue: PdfQueue;
  insightsQueue: InsightsQueue;
  ai: AiUsageDeps;
  now?: () => Date;
};

type Res = Response<unknown, WithBusiness>;

const explainSchema = z.strictObject({ month: monthSchema, language: z.enum(LANGUAGES) });
const reportSchema = z.object(explainSchema.shape);
const fileSchema = reportSchema.extend({ format: z.enum(REPORT_FORMATS) });

/** A text the worker has not delivered by then is taken as failed, so the owner can ask again. */
const WRITING_MS = 3 * 60_000;

/** The monthly summary with its text and export, and the top sellers (F7, FR-9.3, D33). */
export function reportRoutes(deps: ReportDeps): Router {
  const router = Router();
  router.use(['/reports', '/insights'], requireUser(deps), requireBusiness(deps));
  const now = deps.now ?? (() => new Date());

  const shown = (saved: Explanation | null, explained: Explained) => {
    if (!deps.ai.enabled) return { state: 'off', text: null };
    if (saved?.key !== figuresKey(INSIGHTS_PROMPT_VERSION, explained)) return { state: 'none', text: null };
    const late = saved.state === 'writing' && now().getTime() - saved.startedAt.getTime() > WRITING_MS;
    return { state: late ? 'failed' : saved.state, text: saved.text };
  };

  router.get('/reports/monthly', async (req, res: Res) => {
    const query = reportSchema.safeParse(req.query);
    if (!query.success) return invalid(req, res, query.error);
    const { month, language } = query.data;
    const { business } = res.locals;
    const [explained, saved] = await Promise.all([
      readExplained(deps, business, month, indiaDate(now())),
      deps.reports.explanation(business.id, month, language),
    ]);
    res.json({ ...explained.period, ...explained.figures, explanation: shown(saved, explained) });
  });

  // The worker writes the text; the app asks for the report again until it is there (D33).
  router.post('/reports/monthly/explain', async (req, res: Res) => {
    const body = explainSchema.safeParse(req.body);
    if (!body.success) return invalid(req, res, body.error);
    const { month, language } = body.data;
    const { business } = res.locals;
    if (!deps.ai.enabled) return sendError(res, 409, 'invalid_state', 'AI is switched off', req.id);
    const explained = await readExplained(deps, business, month, indiaDate(now()));
    if (isEmptyMonth(explained.figures)) {
      return sendError(res, 409, 'invalid_state', 'Nothing was sold or spent in this month', req.id);
    }
    const current = shown(await deps.reports.explanation(business.id, month, language), explained);
    if (current.state === 'ready' || current.state === 'writing') return res.status(202).json(current);
    // Counted with the shop's AI captures of the day (D19).
    if (!(await deps.ai.usage.claim(business.id, `explain-${randomUUID()}`, deps.ai.dailyLimit, now().getTime()))) {
      return sendError(res, 429, 'rate_limited', "Today's AI limit is used up", req.id);
    }
    await deps.reports.saveExplanation(business.id, month, language, {
      key: figuresKey(INSIGHTS_PROMPT_VERSION, explained),
      state: 'writing',
      text: null,
      startedAt: now(),
    });
    await deps.insightsQueue.explain({ businessId: business.id, month, language });
    res.status(202).json({ state: 'writing', text: null });
  });

  router.get('/reports/monthly/file', async (req, res: Res) => {
    const query = fileSchema.safeParse(req.query);
    if (!query.success) return invalid(req, res, query.error);
    const { month, language, format } = query.data;
    const { business } = res.locals;
    const period = periodOf(month, business.monthStartDay);
    const figures = await readMonth(deps, business, period);
    res.setHeader('cache-control', 'private, no-store');
    res.type('application/octet-stream');
    if (format === 'csv') return res.send(Buffer.from(reportCsv(period, figures, business, language)));
    const key = reportPdfKey(business, period, figures, language);
    const pdf = await deps.files.get(key);
    if (pdf) return res.send(Buffer.from(pdf));
    // The worker has the browser that makes PDFs (D14); the app asks again until it is there.
    await deps.pdfQueue.requestReport({ businessId: business.id, month, language });
    res.status(202).end();
  });

  router.get('/insights', async (_req, res: Res) => {
    const today = indiaDate(now());
    const { id, monthStartDay } = res.locals.business;
    const sold = async (from: string) => ({
      from,
      ...topSellers(await deps.reports.soldItems(id, from, today)),
    });
    const [week, month] = await Promise.all([
      sold(mondayOf(today)),
      sold(periodOf(monthOfDay(today, monthStartDay), monthStartDay).from),
    ]);
    res.json({ today, week, month });
  });

  return router;
}
