import type { Response } from 'express';

/** The one error shape every endpoint returns (see ErrorResponse in openapi.yaml). */
export type ErrorCode =
  | 'invalid_json'
  | 'payload_too_large'
  | 'not_found'
  | 'internal'
  | 'unauthorized'
  | 'forbidden'
  | 'validation_failed'
  | 'setup_required'
  | 'business_exists'
  | 'rate_limited'
  | 'invalid_state'
  | 'has_payments'
  | 'nothing_due'
  | 'quiet_hours';

export type ErrorDetail = { path: string; message: string };

export function sendError(
  res: Response,
  status: number,
  code: ErrorCode,
  message: string,
  requestId: unknown,
  details?: ErrorDetail[],
): void {
  res.status(status).json({ error: { code, message, requestId: String(requestId), ...(details ? { details } : {}) } });
}
