import { Router, type NextFunction, type Request, type Response } from 'express';
import type { BusinessRecord } from '../data/accounts.js';
import type { MasterStore } from '../data/masters.js';
import { requireUser, type AccountDeps, type Authed } from './accounts.js';
import { sendError } from './errors.js';
import { idempotencyKeySchema } from './invoice-validation.js';
import {
  customerCreateSchema,
  customerUpdateSchema,
  itemCreateSchema,
  itemListQuerySchema,
  itemUpdateSchema,
  listQuerySchema,
  stockAdjustSchema,
} from './master-validation.js';
import { toDetails } from './validation.js';

export type MasterDeps = Pick<AccountDeps, 'verifier' | 'store' | 'rateLimit'> & { masters: MasterStore };

export type WithBusiness = Authed & { business: BusinessRecord };
type Res = Response<unknown, WithBusiness>;

const RECORD_ID = /^[0-9a-f]{24}$/;

/** Customers, items and invoices belong to a business, so setup must be done first. */
export function requireBusiness(deps: Pick<AccountDeps, 'store'>) {
  return async (req: Request, res: Response<unknown, Partial<WithBusiness>>, next: NextFunction) => {
    const user = res.locals.user;
    const business = user ? await deps.store.findBusiness(user.id) : null;
    if (!business) {
      sendError(res, 404, 'setup_required', 'Business setup is not done yet', req.id);
      return;
    }
    res.locals.business = business;
    next();
  };
}

/** A malformed ID is answered like a missing record. */
export function recordId(req: Request, res: Response): string | null {
  const id = req.params['id'];
  if (typeof id === 'string' && RECORD_ID.test(id)) return id;
  sendError(res, 404, 'not_found', 'No such record', req.id);
  return null;
}

export const invalid = (req: Request, res: Response, error: Parameters<typeof toDetails>[0]) =>
  sendError(res, 400, 'validation_failed', 'Some fields are not valid', req.id, toDetails(error));

export function masterRoutes(deps: MasterDeps): Router {
  const router = Router();
  router.use(['/customers', '/items'], requireUser(deps), requireBusiness(deps));
  const businessId = (res: Res) => res.locals.business.id;

  router.get('/customers', async (req, res: Res) => {
    const query = listQuerySchema.safeParse(req.query);
    if (!query.success) return invalid(req, res, query.error);
    res.json(await deps.masters.listCustomers(businessId(res), query.data));
  });

  router.post('/customers', async (req, res: Res) => {
    const body = customerCreateSchema.safeParse(req.body);
    if (!body.success) return invalid(req, res, body.error);
    // A new customer gets the language the business uses for bills unless one is chosen.
    const fields = { ...body.data, language: body.data.language ?? res.locals.business.language };
    res.status(201).json(await deps.masters.createCustomer(businessId(res), fields));
  });

  router.get('/customers/:id', async (req, res: Res) => {
    const id = recordId(req, res);
    if (!id) return;
    const customer = await deps.masters.getCustomer(businessId(res), id);
    if (!customer) return sendError(res, 404, 'not_found', 'No such customer', req.id);
    res.json(customer);
  });

  router.put('/customers/:id', async (req, res: Res) => {
    const id = recordId(req, res);
    if (!id) return;
    const body = customerUpdateSchema.safeParse(req.body);
    if (!body.success) return invalid(req, res, body.error);
    const customer = await deps.masters.saveCustomer(businessId(res), id, body.data);
    if (!customer) return sendError(res, 404, 'not_found', 'No such customer', req.id);
    res.json(customer);
  });

  router.get('/items', async (req, res: Res) => {
    const query = itemListQuerySchema.safeParse(req.query);
    if (!query.success) return invalid(req, res, query.error);
    res.json(await deps.masters.listItems(businessId(res), query.data));
  });

  router.post('/items', async (req, res: Res) => {
    const body = itemCreateSchema.safeParse(req.body);
    if (!body.success) return invalid(req, res, body.error);
    res.status(201).json(await deps.masters.createItem(businessId(res), body.data));
  });

  router.get('/items/:id', async (req, res: Res) => {
    const id = recordId(req, res);
    if (!id) return;
    const item = await deps.masters.getItem(businessId(res), id);
    if (!item) return sendError(res, 404, 'not_found', 'No such item', req.id);
    res.json(item);
  });

  router.put('/items/:id', async (req, res: Res) => {
    const id = recordId(req, res);
    if (!id) return;
    const body = itemUpdateSchema.safeParse(req.body);
    if (!body.success) return invalid(req, res, body.error);
    const item = await deps.masters.saveItem(businessId(res), id, body.data);
    if (!item) return sendError(res, 404, 'not_found', 'No such item', req.id);
    res.json(item);
  });

  // Stock added, taken away or counted by hand (FR-9.1, D32).
  router.post('/items/:id/stock-adjust', async (req, res: Res) => {
    const id = recordId(req, res);
    if (!id) return;
    const key = idempotencyKeySchema.safeParse(req.get('idempotency-key'));
    if (!key.success) {
      return sendError(res, 400, 'validation_failed', 'Some fields are not valid', req.id, [
        { path: 'Idempotency-Key', message: key.error.issues[0]?.message ?? 'Missing' },
      ]);
    }
    const body = stockAdjustSchema.safeParse(req.body);
    if (!body.success) return invalid(req, res, body.error);
    const item = await deps.masters.adjustStock(businessId(res), id, key.data, body.data);
    if (item) return res.json(item);
    if (!(await deps.masters.getItem(businessId(res), id))) return sendError(res, 404, 'not_found', 'No such item', req.id);
    sendError(res, 409, 'invalid_state', 'Stock is not tracked for this item', req.id);
  });

  return router;
}
