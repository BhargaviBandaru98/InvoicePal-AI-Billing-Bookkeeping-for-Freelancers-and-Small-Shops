import { Router, type NextFunction, type Request, type Response } from 'express';
import type { TokenVerifier } from '../auth/verifier.js';
import type { AccountStore, BusinessRecord, UserRecord } from '../data/accounts.js';
import { sendError } from './errors.js';
import { addDays, indiaDate } from '../domain/invoice.js';
import type { RateLimiter } from './rate-limit.js';
import { accountDeletionSchema, setupSchema, toDetails, updateSchema } from './validation.js';

export type AccountDeps = {
  verifier: TokenVerifier;
  store: AccountStore;
  rateLimit: RateLimiter;
  /** Google accounts of InvoicePal's own staff, in lower case (D23). */
  staffEmails: ReadonlySet<string>;
  /** The clock; tests pin it to a date. */
  now?: () => Date;
};

/** Sign-in attempts allowed per Firebase account per window (NFR: rate limits on sign-in). */
const SESSION_LIMIT = 30;
const SESSION_WINDOW_SECONDS = 600;
/** Requests of one account per minute on all routes together (D35): far above what the app sends, polling included. */
const USER_LIMIT = 300;
const USER_WINDOW_SECONDS = 60;

/** How long the owner can change their mind after asking to delete the account (D36). */
const DELETION_DAYS = 30;

/** verifiedEmail comes from the sign-in token, never from our database. */
export type Authed = { user: UserRecord; verifiedEmail: string | null };

export const isStaff = (deps: Pick<AccountDeps, 'staffEmails'>, { verifiedEmail }: Pick<Authed, 'verifiedEmail'>) =>
  verifiedEmail !== null && deps.staffEmails.has(verifiedEmail.toLowerCase());

const userJson = (u: UserRecord) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  phone: u.phone,
  appLanguage: u.appLanguage,
  termsAcceptedAt: u.termsAcceptedAt ? u.termsAcceptedAt.toISOString() : null,
  deletionDate: u.deletionDate,
});

const businessJson = (b: BusinessRecord) => ({
  id: b.id,
  name: b.name,
  address: b.address,
  stateCode: b.stateCode,
  gstType: b.gstType,
  gstin: b.gstin,
  billPhone: b.billPhone,
  billLine: b.billLine,
  invoicePrefix: b.invoicePrefix,
  language: b.language,
  reminderDefaults: b.reminderDefaults,
  monthStartDay: b.monthStartDay,
  keepBills: b.keepBills,
  keepBillsYears: b.keepBillsYears,
  billStyle: b.billStyle,
});

const sessionJson = (user: UserRecord, business: BusinessRecord | null, staff: boolean) => ({
  user: userJson(user),
  business: business ? businessJson(business) : null,
  staff,
});

/** Verifies `Authorization: Bearer <Firebase ID token>`, loads (or creates) the user and limits their requests. */
export function requireUser(deps: Pick<AccountDeps, 'verifier' | 'store' | 'rateLimit'>) {
  return async (req: Request, res: Response<unknown, Authed>, next: NextFunction) => {
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
    if (!token) {
      sendError(res, 401, 'unauthorized', 'Sign in required', req.id);
      return;
    }
    let identity;
    try {
      identity = await deps.verifier.verify(token);
    } catch (err) {
      // The reason (expired, wrong project, forged) is logged; the token itself never is.
      req.log.info({ reason: err instanceof Error ? err.message : 'unknown' }, 'ID token rejected');
      sendError(res, 401, 'unauthorized', 'Sign-in token is invalid or expired', req.id);
      return;
    }
    const wait = await deps.rateLimit(`user:${identity.uid}`, USER_LIMIT, USER_WINDOW_SECONDS);
    if (wait > 0) {
      res.setHeader('retry-after', String(wait));
      sendError(res, 429, 'rate_limited', 'Too many requests; try again in a minute', req.id);
      return;
    }
    res.locals.user = await deps.store.ensureUser(identity);
    res.locals.verifiedEmail = identity.emailVerified ? identity.email : null;
    next();
  };
}

export function accountRoutes(deps: AccountDeps): Router {
  const router = Router();
  const auth = requireUser(deps);
  const now = deps.now ?? (() => new Date());

  router.post('/auth/session', auth, async (req, res: Response<unknown, Authed>) => {
    const { user } = res.locals;
    const wait = await deps.rateLimit(`session:${user.id}`, SESSION_LIMIT, SESSION_WINDOW_SECONDS);
    if (wait > 0) {
      res.setHeader('retry-after', String(wait));
      sendError(res, 429, 'rate_limited', 'Too many sign-in attempts', req.id);
      return;
    }
    res.json(sessionJson(user, await deps.store.findBusiness(user.id), isStaff(deps, res.locals)));
  });

  router.get('/me', auth, async (_req, res: Response<unknown, Authed>) => {
    const { user } = res.locals;
    res.json(sessionJson(user, await deps.store.findBusiness(user.id), isStaff(deps, res.locals)));
  });

  const setDeletion = async (res: Response<unknown, Authed>, date: string | null) => {
    const user = await deps.store.setDeletionDate(res.locals.user.id, date);
    res.json(sessionJson(user, await deps.store.findBusiness(user.id), isStaff(deps, res.locals)));
  };

  router.post('/account/deletion', auth, async (req, res: Response<unknown, Authed>) => {
    const parsed = accountDeletionSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'validation_failed', 'Some fields are not valid', req.id, toDetails(parsed.error));
      return;
    }
    const date = addDays(indiaDate(now()), DELETION_DAYS);
    await setDeletion(res, date);
    req.log.info({ userId: res.locals.user.id, date }, 'account deletion asked for');
  });

  router.delete('/account/deletion', auth, async (_req, res: Response<unknown, Authed>) => setDeletion(res, null));

  router.get('/business', auth, async (req, res: Response<unknown, Authed>) => {
    const business = await deps.store.findBusiness(res.locals.user.id);
    if (!business) {
      sendError(res, 404, 'setup_required', 'Business setup is not done yet', req.id);
      return;
    }
    res.json(businessJson(business));
  });

  router.post('/business', auth, async (req, res: Response<unknown, Authed>) => {
    const parsed = setupSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'validation_failed', 'Some fields are not valid', req.id, toDetails(parsed.error));
      return;
    }
    const { acceptTerms, ...input } = parsed.data;
    const result = await deps.store.setUpBusiness(res.locals.user.id, input);
    if (!result) {
      sendError(res, 409, 'business_exists', 'This account already has a business', req.id);
      return;
    }
    res.status(201).json(sessionJson(result.user, result.business, isStaff(deps, res.locals)));
  });

  router.put('/business', auth, async (req, res: Response<unknown, Authed>) => {
    const parsed = updateSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'validation_failed', 'Some fields are not valid', req.id, toDetails(parsed.error));
      return;
    }
    const updated = await deps.store.updateBusiness(res.locals.user.id, parsed.data);
    if (!updated) {
      sendError(res, 404, 'setup_required', 'Business setup is not done yet', req.id);
      return;
    }
    res.json(businessJson(updated));
  });

  return router;
}
