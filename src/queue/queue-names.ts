export const EXTRACTION_QUEUE = 'extraction';
export const SUBMISSION_QUEUE = 'submission';

export const QUEUE_NAMES = [EXTRACTION_QUEUE, SUBMISSION_QUEUE] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

/** Data of a `submission` queue job (consumed by T17). */
export interface SubmissionJobData {
  readonly jobId: string;
}

/** Deterministic BullMQ job ID, so a repeated enqueue adds nothing. */
export const submissionQueueJobId = (jobId: string): string => `submit-${jobId}`;
