import pino, { type DestinationStream, type Logger } from 'pino';
import type { LogLevel } from '../../config/app-config';
import { getCorrelationId } from '../correlation/correlation-context';

/** DI token for the pino logger instance. */
export const LOGGER = Symbol('LOGGER');
export type AppLogger = Logger;

export const REDACTED = '[REDACTED]';

/**
 * Secrets that must never appear in logs (CLAUDE.md). Covers the value at the top level,
 * one level down, and inside request/response header objects.
 */
export const REDACT_PATHS = [
  'GEMINI_API_KEY',
  '*.GEMINI_API_KEY',
  'apiKey',
  '*.apiKey',
  'DB_PASSWORD',
  '*.DB_PASSWORD',
  'password',
  '*.password',
  'authorization',
  '*.authorization',
  '["x-goog-api-key"]',
  '*["x-goog-api-key"]',
  'headers.authorization',
  'headers["x-goog-api-key"]',
  '*.headers.authorization',
  '*.headers["x-goog-api-key"]',
];

export interface CreateLoggerOptions {
  readonly level: LogLevel;
  readonly service: 'api' | 'worker';
  /** Defaults to stdout; tests pass an in-memory stream. */
  readonly destination?: DestinationStream;
}

export function createLogger(options: CreateLoggerOptions): AppLogger {
  return pino(
    {
      level: options.level,
      base: { service: options.service },
      redact: { paths: REDACT_PATHS, censor: REDACTED },
      // Adds the correlation ID of the current request or job, unless a child logger
      // (e.g. pino-http's request logger) already carries it as a binding.
      mixin(_mergeObject, _level, logger) {
        if ('correlationId' in logger.bindings()) return {};
        const correlationId = getCorrelationId();
        return correlationId ? { correlationId } : {};
      },
    },
    options.destination ?? pino.destination({ sync: false }),
  );
}
