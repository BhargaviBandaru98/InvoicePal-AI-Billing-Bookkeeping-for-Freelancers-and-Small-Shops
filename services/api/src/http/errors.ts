import type { Response } from 'express';

/** The one error shape every endpoint returns (see ErrorResponse in openapi.yaml). */
export type ErrorCode = 'invalid_json' | 'payload_too_large' | 'not_found' | 'internal';

export function sendError(res: Response, status: number, code: ErrorCode, message: string, requestId: unknown): void {
  res.status(status).json({ error: { code, message, requestId: String(requestId) } });
}
