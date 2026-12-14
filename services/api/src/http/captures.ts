import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { AiUsage } from '../ai/quota.js';
import { LANGUAGES } from '../data/accounts.js';
import { CAPTURE_INTENTS, type CaptureInput, type CaptureRecord, type CaptureStore } from '../data/captures.js';
import {
  captureFileKey,
  contentTypesOf,
  MAX_CAPTURE_FILE_BYTES,
  readCaptureFileKey,
  UPLOAD_KINDS,
  UPLOAD_LINK_SECONDS,
} from '../files/capture-files.js';
import type { FileStore } from '../files/store.js';
import type { CaptureQueue } from '../queue/queues.js';
import { requireUser, type AccountDeps } from './accounts.js';
import { sendError } from './errors.js';
import { idempotencyKeySchema } from './invoice-validation.js';
import { invalid, recordId, requireBusiness, type WithBusiness } from './masters.js';

/** The AI capture switch and each business's daily AI captures (D19). */
export type AiUsageDeps = { enabled: boolean; dailyLimit: number; usage: AiUsage; clock?: () => number };

export type CaptureRouteDeps = Pick<AccountDeps, 'verifier' | 'store' | 'rateLimit'> & {
  captures: CaptureStore;
  captureQueue: CaptureQueue;
  ai: AiUsageDeps;
  files: FileStore;
  now?: () => Date;
};

/** Upload links one business may ask for per hour (requirements: rate limits on uploads). */
const UPLOAD_LIMIT = 60;
const UPLOAD_WINDOW_SECONDS = 3600;
/** Captures one business may make per hour; what may use AI is limited further, per day (D19). */
const CAPTURE_LIMIT = 120;
const CAPTURE_WINDOW_SECONDS = 3600;

type Res = Response<unknown, WithBusiness>;

/** A typed bill, or the fileKey of an uploaded voice note or photo (D18, D20). */
export const captureCreateSchema = z
  .object({
    kind: z.enum(['text', 'audio', 'image']),
    intent: z.enum(CAPTURE_INTENTS),
    text: z.string().trim().min(1, 'Type the bill').max(1000, 'At most 1,000 characters').optional(),
    fileKey: z.string().max(200).optional(),
    language: z.enum(LANGUAGES).optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    if (body.kind === 'text' && body.text === undefined) ctx.addIssue({ code: 'custom', path: ['text'], message: 'Type the bill' });
    if (body.kind === 'text' && body.fileKey !== undefined) ctx.addIssue({ code: 'custom', path: ['fileKey'], message: 'Not for a typed bill' });
    if (body.kind !== 'text' && body.fileKey === undefined) ctx.addIssue({ code: 'custom', path: ['fileKey'], message: 'Upload the file first' });
    if (body.kind !== 'text' && body.text !== undefined) ctx.addIssue({ code: 'custom', path: ['text'], message: 'Only for a typed bill' });
    if (body.kind !== 'audio' && body.language !== undefined) ctx.addIssue({ code: 'custom', path: ['language'], message: 'Only for a voice note' });
  });

export const uploadCreateSchema = z
  .object({
    kind: z.enum(UPLOAD_KINDS),
    contentType: z.string().max(100),
    size: z.number().int().min(1).max(MAX_CAPTURE_FILE_BYTES, 'At most 10 MB'),
  })
  .strict()
  .superRefine((body, ctx) => {
    if (!contentTypesOf(body.kind).includes(body.contentType)) {
      ctx.addIssue({ code: 'custom', path: ['contentType'], message: `One of ${contentTypesOf(body.kind).join(', ')}` });
    }
  });

// extractedBy (D19) and language (D20) are internal.
const toJson = ({ extractedBy: _by, language: _language, ...c }: CaptureRecord) => ({
  ...c,
  aiBusyUntil: c.aiBusyUntil?.toISOString() ?? null,
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
});

export function captureRoutes(deps: CaptureRouteDeps): Router {
  const router = Router();
  router.use(['/captures', '/ai', '/uploads'], requireUser(deps), requireBusiness(deps));
  const businessId = (res: Res) => res.locals.business.id;
  const now = deps.now ?? (() => new Date());
  const badField = (req: Request, res: Res, path: string, message: string) =>
    sendError(res, 400, 'validation_failed', 'Some fields are not valid', req.id, [{ path, message }]);

  router.post('/uploads', async (req: Request, res: Res) => {
    const body = uploadCreateSchema.safeParse(req.body);
    if (!body.success) return invalid(req, res, body.error);
    const wait = await deps.rateLimit(`upload:${businessId(res)}`, UPLOAD_LIMIT, UPLOAD_WINDOW_SECONDS);
    if (wait > 0) {
      res.setHeader('retry-after', String(wait));
      return sendError(res, 429, 'rate_limited', 'Too many uploads; try again later', req.id);
    }
    const { kind, contentType, size } = body.data;
    const fileKey = captureFileKey(businessId(res), kind, contentType);
    const uploadUrl = await deps.files.signPut(fileKey, contentType, size, UPLOAD_LINK_SECONDS);
    res.status(201).json({
      fileKey,
      uploadUrl,
      headers: { 'Content-Type': contentType },
      expiresAt: new Date(now().getTime() + UPLOAD_LINK_SECONDS * 1000).toISOString(),
    });
  });

  router.post('/captures', async (req: Request, res: Res) => {
    const key = idempotencyKeySchema.safeParse(req.get('idempotency-key'));
    if (!key.success) {
      return sendError(res, 400, 'validation_failed', 'Some fields are not valid', req.id, [
        { path: 'Idempotency-Key', message: key.error.issues[0]?.message ?? 'Missing' },
      ]);
    }
    const body = captureCreateSchema.safeParse(req.body);
    if (!body.success) return invalid(req, res, body.error);
    const wait = await deps.rateLimit(`capture:${businessId(res)}`, CAPTURE_LIMIT, CAPTURE_WINDOW_SECONDS);
    if (wait > 0) {
      res.setHeader('retry-after', String(wait));
      return sendError(res, 429, 'rate_limited', 'Too many captures; try again later', req.id);
    }
    const { kind, intent, text, fileKey, language } = body.data;
    let input: CaptureInput;
    if (kind === 'text') {
      input = { kind, intent, text: text ?? '' };
    } else {
      // Only a file this business uploaded, of the kind named, that is really there and not too large.
      const named = readCaptureFileKey(fileKey ?? '');
      if (!named || named.businessId !== businessId(res) || named.kind !== kind) {
        return badField(req, res, 'fileKey', 'Not an upload of this kind');
      }
      const file = await deps.files.head(fileKey ?? '');
      if (!file) return badField(req, res, 'fileKey', 'Upload the file first');
      if (file.size > MAX_CAPTURE_FILE_BYTES) return badField(req, res, 'fileKey', 'At most 10 MB');
      if (file.contentType !== null && file.contentType !== named.contentType) {
        return badField(req, res, 'fileKey', 'The file is not of the type it was uploaded as');
      }
      input =
        kind === 'audio'
          ? { kind, intent, fileKey: fileKey ?? '', language: language ?? null }
          : { kind, intent, fileKey: fileKey ?? '' };
    }
    const { capture, created } = await deps.captures.create(businessId(res), key.data, input);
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

  // Through the API, not a link to storage: only the business's own sign-in opens a bill's photo (D30).
  router.get('/captures/:id/photo', async (req: Request, res: Res) => {
    const id = recordId(req, res);
    if (!id) return;
    const capture = await deps.captures.get(businessId(res), id);
    const named = capture?.kind === 'image' && capture.fileKey !== null ? readCaptureFileKey(capture.fileKey) : null;
    const data = named && capture?.fileKey ? await deps.files.get(capture.fileKey) : null;
    if (!named || !data) return sendError(res, 404, 'not_found', 'No such photo', req.id);
    res.setHeader('cache-control', 'private, no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.type(named.contentType).send(Buffer.from(data));
  });

  router.get('/ai/usage', async (_req: Request, res: Res) => {
    const { enabled, dailyLimit } = deps.ai;
    const used = await deps.ai.usage.used(businessId(res), (deps.ai.clock ?? Date.now)());
    res.json({ enabled, limit: dailyLimit, used, left: Math.max(0, dailyLimit - used) });
  });

  return router;
}
