import { Router, type Request, type Response } from 'express';
import type { CaptureStore } from '../data/captures.js';
import type { ExpenseChange, ExpenseStore, StockLine } from '../data/expenses.js';
import type { MasterStore } from '../data/masters.js';
import { expenseTotals, sameSpelling } from '../domain/expenses.js';
import { indiaDate } from '../domain/invoice.js';
import { periodOf } from '../domain/reports.js';
import { requireUser, type AccountDeps } from './accounts.js';
import { sendError } from './errors.js';
import { expenseMonthSchema, expenseSchema } from './expense-validation.js';
import { idempotencyKeySchema } from './invoice-validation.js';
import { invalid, recordId, requireBusiness, type WithBusiness } from './masters.js';

export type ExpenseDeps = Pick<AccountDeps, 'verifier' | 'store' | 'rateLimit'> & {
  expenses: ExpenseStore;
  captures: Pick<CaptureStore, 'get'>;
  items: Pick<MasterStore, 'getItem'>;
  now?: () => Date;
};

type Res = Response<unknown, WithBusiness>;

/** The expense log (F6, D27). */
export function expenseRoutes(deps: ExpenseDeps): Router {
  const router = Router();
  router.use(['/expenses', '/expense-choices'], requireUser(deps), requireBusiness(deps));
  const now = deps.now ?? (() => new Date());
  const today = () => indiaDate(now());
  const businessId = (res: Res) => res.locals.business.id;
  const badField = (req: Request, res: Res, path: string, message: string) =>
    sendError(res, 400, 'validation_failed', 'Some fields are not valid', req.id, [{ path, message }]);

  /** The checked expense, or null once an error is sent. */
  async function readFields(req: Request, res: Res): Promise<ExpenseChange | null> {
    const body = expenseSchema.safeParse(req.body);
    if (!body.success) {
      invalid(req, res, body.error);
      return null;
    }
    if (body.data.date > today()) {
      badField(req, res, 'date', 'The date is today or earlier');
      return null;
    }
    const { ownCategory, captureId, stockLines: wanted, ...rest } = body.data;
    if (captureId !== null) {
      const capture = await deps.captures.get(businessId(res), captureId);
      if (capture?.kind !== 'image' || capture.intent !== 'expense') {
        badField(req, res, 'captureId', 'No such photo of an expense');
        return null;
      }
    }
    // Each line names an item of this shop; its name and unit are kept with the purchase (D39).
    let stockLines: StockLine[] | undefined;
    if (wanted) {
      stockLines = [];
      for (const [i, line] of wanted.entries()) {
        const item = await deps.items.getItem(businessId(res), line.itemId);
        if (!item) {
          badField(req, res, `stockLines.${i}.itemId`, 'No such item');
          return null;
        }
        stockLines.push({ itemId: item.id, name: item.name, unit: item.unit, qty: line.qty });
      }
    }
    const own = ownCategory === null ? null : sameSpelling(ownCategory, await deps.expenses.ownCategories(businessId(res)));
    return { ...rest, ownCategory: own, captureId, stockLines };
  }

  router.get('/expenses', async (req, res: Res) => {
    const query = expenseMonthSchema.safeParse(req.query);
    if (!query.success) return invalid(req, res, query.error);
    const month = query.data.month ?? today().slice(0, 7);
    // Always the calendar month; only the reports follow the shop's own month (D34).
    const { from, to } = periodOf(month, 1);
    const expenses = await deps.expenses.between(businessId(res), from, to);
    res.json({ month, ...expenseTotals(expenses), expenses });
  });

  router.post('/expenses', async (req, res: Res) => {
    const key = idempotencyKeySchema.safeParse(req.get('idempotency-key'));
    if (!key.success) return badField(req, res, 'Idempotency-Key', key.error.issues[0]?.message ?? 'Missing');
    const fields = await readFields(req, res);
    if (!fields) return;
    const { expense, created } = await deps.expenses.create(businessId(res), key.data, {
      ...fields,
      stockLines: fields.stockLines ?? [],
    });
    res.status(created ? 201 : 200).json(expense);
  });

  router.get('/expenses/:id', async (req, res: Res) => {
    const id = recordId(req, res);
    if (!id) return;
    const expense = await deps.expenses.get(businessId(res), id);
    if (!expense) return sendError(res, 404, 'not_found', 'No such expense', req.id);
    res.json(expense);
  });

  router.put('/expenses/:id', async (req, res: Res) => {
    const id = recordId(req, res);
    if (!id) return;
    const fields = await readFields(req, res);
    if (!fields) return;
    const expense = await deps.expenses.save(businessId(res), id, fields);
    if (!expense) return sendError(res, 404, 'not_found', 'No such expense', req.id);
    res.json(expense);
  });

  router.delete('/expenses/:id', async (req, res: Res) => {
    const id = recordId(req, res);
    if (!id) return;
    const removed = await deps.expenses.remove(businessId(res), id);
    if (!removed) return sendError(res, 404, 'not_found', 'No such expense', req.id);
    res.status(204).end();
  });

  router.get('/expense-choices', async (_req, res: Res) => {
    const [vendors, ownCategories] = await Promise.all([
      deps.expenses.vendors(businessId(res)),
      deps.expenses.ownCategories(businessId(res)),
    ]);
    res.json({ vendors, ownCategories });
  });

  return router;
}
