import type { INestApplication } from '@nestjs/common';
import { correlationIdMiddleware } from '../correlation/correlation-id.middleware';
import { LOGGER, type AppLogger } from '../logging/logger';
import { createHttpLoggerMiddleware } from './http-logger.middleware';

/**
 * Express-level middleware for the API. Call before `app.init()`/`app.listen()` so it runs
 * ahead of Nest's body parser: every response, including parse errors, gets `X-Request-Id`.
 */
export function configureHttpApp(app: INestApplication): void {
  const logger = app.get<AppLogger>(LOGGER);
  app.use(correlationIdMiddleware);
  app.use(createHttpLoggerMiddleware(logger));
}
