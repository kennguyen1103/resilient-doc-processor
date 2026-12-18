import { Writable } from 'node:stream';
import { createLogger, type AppLogger } from '../../src/common/logging/logger';

export type LogLine = Record<string, unknown>;

/** A real pino logger writing synchronously to memory, for assertions on log output. */
export function createCapturingLogger(service: 'api' | 'worker' = 'api'): {
  logger: AppLogger;
  lines: LogLine[];
  raw: () => string;
} {
  const chunks: string[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      chunks.push(chunk.toString());
      callback();
    },
  });
  const logger = createLogger({ level: 'trace', service, destination });
  const raw = (): string => chunks.join('');
  return {
    logger,
    raw,
    get lines() {
      return raw()
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as LogLine);
    },
  };
}
