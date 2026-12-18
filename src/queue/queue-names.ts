export const EXTRACTION_QUEUE = 'extraction';
export const SUBMISSION_QUEUE = 'submission';

export const QUEUE_NAMES = [EXTRACTION_QUEUE, SUBMISSION_QUEUE] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];
