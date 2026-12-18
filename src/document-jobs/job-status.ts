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

/**
 * Allowed status changes, keyed by the current status. A status may move to itself where a
 * processor re-runs after a delayed retry or a redelivery (EXTRACTING, SUBMITTING).
 * FAILED moves back to RECEIVED or EXTRACTED only through the manual retry (T18).
 */
export const JOB_STATUS_TRANSITIONS: Readonly<Record<JobStatus, readonly JobStatus[]>> = {
  RECEIVED: ['EXTRACTING', 'FAILED'],
  EXTRACTING: ['EXTRACTING', 'EXTRACTED', 'FAILED'],
  EXTRACTED: ['SUBMITTING', 'FAILED'],
  SUBMITTING: ['SUBMITTING', 'COMPLETED', 'FAILED'],
  COMPLETED: [],
  FAILED: ['RECEIVED', 'EXTRACTED'],
};

export function canTransition(from: JobStatus, to: JobStatus): boolean {
  return JOB_STATUS_TRANSITIONS[from].includes(to);
}

/**
 * Statuses a job may be in before it moves to `to`: the list for the conditional
 * `UPDATE ... WHERE id = ? AND status IN (...)`.
 */
export function statusesAllowedBefore(to: JobStatus): JobStatus[] {
  return JOB_STATUSES.filter((from) => canTransition(from, to));
}
