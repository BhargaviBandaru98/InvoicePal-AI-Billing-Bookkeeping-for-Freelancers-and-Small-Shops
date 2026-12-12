import { z } from 'zod';
import { createInsights } from '../../agents/insights/agent.js';
import { factsOf } from '../../agents/insights/explain.js';
import { INSIGHTS_PROMPT_VERSION } from '../../agents/insights/prompt.js';
import { runStep } from '../../agents/runtime.js';
import type { AiRouter } from '../../ai/router.js';
import { LANGUAGES, type AccountStore } from '../../data/accounts.js';
import type { AgentRunStore } from '../../data/agent-runs.js';
import { figuresKey, readExplained, readMonth, type ReportSources } from '../../data/reports.js';
import { indiaDate } from '../../domain/invoice.js';
import { periodOf } from '../../domain/reports.js';
import type { FileStore } from '../../files/store.js';
import { renderReport, reportPdfKey } from '../../render/report.js';
import type { PdfMaker } from '../pdf.js';

const jobSchema = z.object({ businessId: z.string(), month: z.string(), language: z.enum(LANGUAGES) });

type Accounts = Pick<AccountStore, 'getBusiness'>;

/** Makes and stores the PDF of a month's summary, from the figures as they are now (FR-7.3, D33). */
export async function makeReportPdf(
  deps: ReportSources & { accounts: Accounts; files: FileStore; maker: PdfMaker },
  data: unknown,
): Promise<{ key: string } | { skipped: 'not_found' }> {
  const { businessId, month, language } = jobSchema.parse(data);
  const business = await deps.accounts.getBusiness(businessId);
  if (!business) return { skipped: 'not_found' };
  const period = periodOf(month, business.monthStartDay);
  const figures = await readMonth(deps, business, period);
  const key = reportPdfKey(business, period, figures, language);
  await deps.files.put(key, await deps.maker.make(renderReport(period, figures, business, language)), 'application/pdf');
  return { key };
}

/** Writes the short text about a month with the Insights agent (FR-7.2, D33). */
export async function writeExplanation(
  deps: ReportSources & { accounts: Accounts; runs: AgentRunStore; router: AiRouter; clock?: () => number },
  data: unknown,
  jobId: string | null,
): Promise<{ state: 'ready' | 'failed' } | { skipped: 'not_found' }> {
  const { businessId, month, language } = jobSchema.parse(data);
  const started = new Date((deps.clock ?? Date.now)());
  const business = await deps.accounts.getBusiness(businessId);
  if (!business) return { skipped: 'not_found' };
  const explained = await readExplained(deps, business, month, indiaDate(started));
  const agent = createInsights({ router: deps.router });
  const result = await runStep(
    agent,
    agent.steps.explain,
    { language, ...factsOf(explained, language) },
    { businessId, captureId: null, jobId },
    deps.runs,
    deps.clock,
  );
  // Out of quota counts as failed: the owner is waiting on the page, and can ask again.
  const text = result.ok && result.output.kind === 'written' ? result.output.text : null;
  const state = text === null ? 'failed' : 'ready';
  await deps.reports.saveExplanation(businessId, month, language, {
    key: figuresKey(INSIGHTS_PROMPT_VERSION, explained),
    state,
    text,
    startedAt: started,
  });
  return { state };
}
