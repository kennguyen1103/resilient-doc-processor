import { randomUUID } from 'node:crypto';
import { getCorrelationId, runWithCorrelationId } from './correlation-context';

/** Every queue job's data carries the correlation ID of the request that created it. */
export interface CorrelatedJobData {
  readonly correlationId: string;
}

/** Adds the current correlation ID to queue job data. Use for every `queue.add()`. */
export function withCorrelationId<T extends object>(data: T): T & CorrelatedJobData {
  return { ...data, correlationId: getCorrelationId() ?? randomUUID() };
}

/** Runs a processor's work inside the correlation context of the job that triggered it. */
export function runInJobContext<T>(data: Partial<CorrelatedJobData>, fn: () => T): T {
  return runWithCorrelationId(data.correlationId ?? randomUUID(), fn);
}
