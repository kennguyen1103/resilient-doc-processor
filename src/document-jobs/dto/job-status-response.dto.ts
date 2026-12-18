import { SAFE_MESSAGES } from '../../common/errors/safe-messages';
import type { DocumentJob } from '../entities/document-job.entity';
import type { JobStage, JobStatus } from '../entities/job-enums';

export class JobErrorDto {
  code!: string;
  /** Always from SAFE_MESSAGES, never upstream text. */
  message!: string;
}

/** Body of `200 OK` for `GET /api/v1/document-jobs/{jobId}`. */
export class JobStatusResponseDto {
  jobId!: string;
  status!: JobStatus;
  createdAt!: string;
  updatedAt!: string;
  attemptCount!: number;
  nextRetryAt!: string | null;
  failedStage!: JobStage | null;
  error!: JobErrorDto | null;
  /** Validated extraction, present from EXTRACTED onwards. */
  extraction!: unknown;
  /** Present only when COMPLETED. */
  vendorReference!: string | null;
}

const EXTRACTED_STATUSES: ReadonlySet<JobStatus> = new Set([
  'EXTRACTED',
  'SUBMITTING',
  'COMPLETED',
]);

/** True once extraction has succeeded, including a job that later failed at submission. */
function hasExtraction(job: DocumentJob): boolean {
  return (
    EXTRACTED_STATUSES.has(job.status) ||
    (job.status === 'FAILED' && job.failedStage === 'SUBMISSION')
  );
}

/**
 * The message comes from SAFE_MESSAGES at read time; the stored `error_message` column is
 * never returned, so nothing written there can reach the client.
 */
function toJobError(errorCode: string | null): JobErrorDto | null {
  if (errorCode === null) return null;
  const message = Object.hasOwn(SAFE_MESSAGES, errorCode)
    ? SAFE_MESSAGES[errorCode as keyof typeof SAFE_MESSAGES]
    : SAFE_MESSAGES.INTERNAL_ERROR;
  return { code: errorCode, message };
}

export function toJobStatusResponse(job: DocumentJob): JobStatusResponseDto {
  return {
    jobId: job.id,
    status: job.status,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
    attemptCount: job.attemptCount,
    nextRetryAt: job.nextRetryAt ? job.nextRetryAt.toISOString() : null,
    failedStage: job.failedStage,
    error: toJobError(job.errorCode),
    extraction: hasExtraction(job) ? (job.extractionResult ?? null) : null,
    vendorReference: job.status === 'COMPLETED' ? job.vendorReference : null,
  };
}
