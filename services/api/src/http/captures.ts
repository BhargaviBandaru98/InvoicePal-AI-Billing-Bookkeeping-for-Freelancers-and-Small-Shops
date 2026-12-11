import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { CAPTURE_INTENTS, type CaptureRecord, type CaptureStore } from '../data/captures.js';
import type { CaptureQueue } from '../queue/queues.js';
import { requireUser, type AccountDeps } from './accounts.js';
import { sendError } from './errors.js';
import { idempotencyKeySchema } from './invoice-validation.js';
import { invalid, recordId, requireBusiness, type WithBusiness } from './masters.js';

export type CaptureRouteDeps = Pick<AccountDeps, 'verifier' | 'store'> & {
  captures: CaptureStore;
  captureQueue: CaptureQueue;
};

type Res = Response<unknown, WithBusiness>;

/** Typed text only for now; audio and image join with uploads (D18). */
export const captureCreateSchema = z
  .object({
    kind: z.literal('text'),
    intent: z.enum(CAPTURE_INTENTS),
    text: z.string().trim().min(1, 'Type the bill').max(1000, 'At most 1,000 characters'),
  })
  .strict();

const toJson = (c: CaptureRecord) => ({ ...c, createdAt: c.createdAt.toISOString(), updatedAt: c.updatedAt.toISOString() });

export function captureRoutes(deps: CaptureRouteDeps): Router {
  const router = Router();
  router.use('/captures', requireUser(deps), requireBusiness(deps));
  const businessId = (res: Res) => res.locals.business.id;

  router.post('/captures', async (req: Request, res: Res) => {
    const key = idempotencyKeySchema.safeParse(req.get('idempotency-key'));
    if (!key.success) {
      return sendError(res, 400, 'validation_failed', 'Some fields are not valid', req.id, [
        { path: 'Idempotency-Key', message: key.error.issues[0]?.message ?? 'Missing' },
      ]);
    }
    const body = captureCreateSchema.safeParse(req.body);
    if (!body.success) return invalid(req, res, body.error);
    const { capture, created } = await deps.captures.create(businessId(res), key.data, body.data);
    // Also on a repeat: if the first add was lost, this one starts the job (the same job ID is never added twice).
    if (capture.status === 'queued') await deps.captureQueue.request({ businessId: businessId(res), captureId: capture.id });
    res.status(created ? 201 : 200).json(toJson(capture));
  });

  router.get('/captures/:id', async (req: Request, res: Res) => {
    const id = recordId(req, res);
    if (!id) return;
    const capture = await deps.captures.get(businessId(res), id);
    if (!capture) return sendError(res, 404, 'not_found', 'No such capture', req.id);
    res.json(toJson(capture));
  });

  return router;
}
