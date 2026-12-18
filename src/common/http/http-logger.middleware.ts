import type { RequestHandler } from 'express';
import { pinoHttp } from 'pino-http';
import { CORRELATION_HEADER } from '../correlation/correlation-id.middleware';
import type { AppLogger } from '../logging/logger';

/**
 * One access-log line per request: method, url, status and duration. Headers and bodies are
 * never logged.
 */
export function createHttpLoggerMiddleware(logger: AppLogger): RequestHandler {
  return pinoHttp({
    logger,
    genReqId: (_req, res) => String(res.getHeader(CORRELATION_HEADER) ?? ''),
    customProps: (_req, res) => ({ correlationId: res.getHeader(CORRELATION_HEADER) }),
    serializers: {
      req: (req: { method?: string; url?: string }) => ({ method: req.method, url: req.url }),
      res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
    },
  });
}
