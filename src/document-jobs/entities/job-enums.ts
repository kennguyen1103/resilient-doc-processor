/** Lifecycle of a document job (`document_jobs.status`). */
export const JOB_STATUSES = [
  'RECEIVED',
  'EXTRACTING',
  'EXTRACTED',
  'SUBMITTING',
  'COMPLETED',
  'FAILED',
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/** Processing stage: where a job failed, or which external call an attempt was. */
export const JOB_STAGES = ['EXTRACTION', 'SUBMISSION'] as const;
export type JobStage = (typeof JOB_STAGES)[number];

/** Result of one call to Gemini or the vendor (`job_attempts.outcome`). */
export const ATTEMPT_OUTCOMES = ['SUCCESS', 'RETRY_SCHEDULED', 'FAILED'] as const;
export type AttemptOutcome = (typeof ATTEMPT_OUTCOMES)[number];
