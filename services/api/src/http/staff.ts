import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { mask } from '../ai/mask.js';
import { RUN_FILTERS, type StaffRun, type StaffStore } from '../data/staff.js';
import { isStaff, requireUser, type AccountDeps, type Authed } from './accounts.js';
import { sendError } from './errors.js';
import { invalid, recordId } from './masters.js';

export type StaffRouteDeps = Pick<AccountDeps, 'verifier' | 'store' | 'rateLimit' | 'staffEmails'> & { staff: StaffStore };

export const runListSchema = z.object({
  show: z.enum(RUN_FILTERS).default('all'),
  q: z
    .string()
    .trim()
    .max(60)
    .optional()
    .transform((v) => v || undefined),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/** Staff read what a model read: names, but never a phone number. */
const hidePhones = (text: string) => mask(text, { names: false, customerNames: [], itemNames: [] }).text;

const runJson = (r: StaffRun) => ({ ...r, createdAt: r.createdAt.toISOString() });

/** InvoicePal's own staff only (D23): the Agent runs page (D10). Read-only. */
export function staffRoutes(deps: StaffRouteDeps): Router {
  const router = Router();
  router.use('/staff', requireUser(deps), (req: Request, res: Response<unknown, Authed>, next: NextFunction) => {
    if (isStaff(deps, res.locals)) next();
    else sendError(res, 403, 'forbidden', 'Only for InvoicePal staff', req.id);
  });

  router.get('/staff/agent-runs', async (req, res) => {
    const query = runListSchema.safeParse(req.query);
    if (!query.success) return invalid(req, res, query.error);
    const page = await deps.staff.listRuns(query.data);
    res.json({ data: page.data.map(runJson), nextOffset: page.nextOffset });
  });

  router.get('/staff/agent-runs/:id', async (req, res) => {
    const id = recordId(req, res);
    if (!id) return;
    const run = await deps.staff.openRun(id);
    if (!run) return sendError(res, 404, 'not_found', 'No such run', req.id);
    res.json({
      capture: run.capture && {
        ...run.capture,
        input: run.capture.input === null ? null : hidePhones(run.capture.input),
        createdAt: run.capture.createdAt.toISOString(),
      },
      runs: run.runs.map(({ output, ...r }) => ({
        ...runJson(r),
        output: output === null ? null : hidePhones(JSON.stringify(output, null, 2)),
      })),
    });
  });

  return router;
}
