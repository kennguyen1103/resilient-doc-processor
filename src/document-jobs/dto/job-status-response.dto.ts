import { ApiProperty } from '@nestjs/swagger';
import { SAFE_MESSAGES } from '../../common/errors/safe-messages';
import type { DocumentJob } from '../entities/document-job.entity';
import { JOB_STAGES, type JobStage } from '../entities/job-enums';
import { isManuallyRetryable, JOB_STATUSES, type JobStatus } from '../job-status';

export class JobErrorDto {
  @ApiProperty({ example: 'QUEUE_UNAVAILABLE' })
  code!: string;

  /** Always from SAFE_MESSAGES, never upstream text. */
  @ApiProperty({
    description: 'A fixed message for the code, never upstream text.',
    example: SAFE_MESSAGES.QUEUE_UNAVAILABLE,
  })
  message!: string;
}

/** Body of `200 OK` for `GET /api/v1/document-jobs/{jobId}`. */
export class JobStatusResponseDto {
  @ApiProperty({ format: 'uuid', example: '3f1c2b9e-7a4d-4e8b-9c1f-2d5e6a7b8c9d' })
  jobId!: string;

  @ApiProperty({ enum: JOB_STATUSES, enumName: 'JobStatus', example: 'EXTRACTING' })
  status!: JobStatus;

  @ApiProperty({ format: 'date-time', example: '2026-12-18T09:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ format: 'date-time', example: '2026-12-18T09:00:05.000Z' })
  updatedAt!: string;

  @ApiProperty({ example: 2 })
  attemptCount!: number;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    example: '2026-12-18T09:00:15.000Z',
    description: 'When the next automatic retry is scheduled, if any.',
  })
  nextRetryAt!: string | null;

  @ApiProperty({
    enum: JOB_STAGES,
    enumName: 'JobStage',
    nullable: true,
    example: null,
    description: 'Stage that failed, when status is FAILED.',
  })
  failedStage!: JobStage | null;

  @ApiProperty({ type: JobErrorDto, nullable: true, example: null })
  error!: JobErrorDto | null;

  /** Validated extraction, present from EXTRACTED onwards. */
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    example: null,
    description: 'Validated extraction, present from EXTRACTED onwards.',
  })
  extraction!: unknown;

  /** Present only when COMPLETED. */
  @ApiProperty({
    type: String,
    nullable: true,
    example: null,
    description: 'Vendor reference, present only when COMPLETED.',
  })
  vendorReference!: string | null;

  @ApiProperty({
    example: false,
    description:
      'True only for a FAILED job that `POST /api/v1/document-jobs/{jobId}/retry` would accept.',
  })
  retryable!: boolean;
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
    retryable: isManuallyRetryable(job),
  };
}
