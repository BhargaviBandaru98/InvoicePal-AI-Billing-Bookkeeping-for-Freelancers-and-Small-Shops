import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { AiUsage } from '../ai/quota.js';
import { CAPTURE_INTENTS, type CaptureRecord, type CaptureStore } from '../data/captures.js';
import type { CaptureQueue } from '../queue/queues.js';
import { requireUser, type AccountDeps } from './accounts.js';
import { sendError } from './errors.js';
import { idempotencyKeySchema } from './invoice-validation.js';
import { invalid, recordId, requireBusiness, type WithBusiness } from './masters.js';

/** The AI capture switch and each business's daily AI captures (D19). */
export type AiUsageDeps = { enabled: boolean; dailyLimit: number; usage: AiUsage; clock?: () => number };

export type CaptureRouteDeps = Pick<AccountDeps, 'verifier' | 'store'> & {
  captures: CaptureStore;
  captureQueue: CaptureQueue;
  ai: AiUsageDeps;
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

// extractedBy is internal (D19).
const toJson = ({ extractedBy: _internal, ...c }: CaptureRecord) => ({
  ...c,
  aiBusyUntil: c.aiBusyUntil?.toISOString() ?? null,
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
});

export function captureRoutes(deps: CaptureRouteDeps): Router {
  const router = Router();
  router.use(['/captures', '/ai'], requireUser(deps), requireBusiness(deps));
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

  router.get('/ai/usage', async (_req: Request, res: Res) => {
    const { enabled, dailyLimit } = deps.ai;
    const used = await deps.ai.usage.used(businessId(res), (deps.ai.clock ?? Date.now)());
    res.json({ enabled, limit: dailyLimit, used, left: Math.max(0, dailyLimit - used) });
  });

  return router;
}
