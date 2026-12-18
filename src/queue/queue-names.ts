export const EXTRACTION_QUEUE = 'extraction';
export const SUBMISSION_QUEUE = 'submission';

export const QUEUE_NAMES = [EXTRACTION_QUEUE, SUBMISSION_QUEUE] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

/** Data of a `submission` queue job (consumed by T17). */
export interface SubmissionJobData {
  readonly jobId: string;
}

/** Data of an `extraction` queue job. */
export interface ExtractionJobData {
  readonly jobId: string;
}

/**
 * Deterministic BullMQ job IDs, so a repeated enqueue in the same round adds nothing. A manual
 * retry (T18) starts a new round with its own ID; otherwise BullMQ would ignore the new job
 * while the finished one from the earlier round is still kept.
 */
const queueJobId = (prefix: string, jobId: string, round: number): string =>
  round > 0 ? `${prefix}-${jobId}-r${round}` : `${prefix}-${jobId}`;

export const extractionQueueJobId = (jobId: string, round = 0): string =>
  queueJobId('extract', jobId, round);

export const submissionQueueJobId = (jobId: string, round = 0): string =>
  queueJobId('submit', jobId, round);
