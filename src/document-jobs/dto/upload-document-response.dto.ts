import type { JobStatus } from '../entities/job-enums';

/** Body of `202 Accepted` for `POST /api/v1/document-jobs`. */
export class UploadDocumentResponseDto {
  jobId!: string;
  /** `RECEIVED` for a new job; the current status when an existing job is returned. */
  status!: JobStatus;
  statusUrl!: string;
}
