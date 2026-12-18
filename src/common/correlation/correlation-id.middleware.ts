import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { runWithCorrelationId } from './correlation-context';

export const CORRELATION_HEADER = 'x-request-id';

/** Accept only short, header-safe IDs from clients; anything else is replaced. */
const VALID_ID = /^[A-Za-z0-9._:-]{1,128}$/;

export function resolveCorrelationId(incoming: string | string[] | undefined): string {
  return typeof incoming === 'string' && VALID_ID.test(incoming) ? incoming : randomUUID();
}

/**
 * Reads `X-Request-Id` or generates one, returns it in the response header and runs the rest
 * of the request inside the correlation context. Registered with `app.use()` before the body
 * parser, so even parse errors carry the header.
 */
export function correlationIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const correlationId = resolveCorrelationId(req.headers[CORRELATION_HEADER]);
  res.setHeader(CORRELATION_HEADER, correlationId);
  runWithCorrelationId(correlationId, next);
}
