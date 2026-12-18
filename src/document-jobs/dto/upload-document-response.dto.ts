import { ApiProperty } from '@nestjs/swagger';
import { JOB_STATUSES, type JobStatus } from '../entities/job-enums';

/** Body of `202 Accepted` for `POST /api/v1/document-jobs`. */
export class UploadDocumentResponseDto {
  @ApiProperty({ format: 'uuid', example: '3f1c2b9e-7a4d-4e8b-9c1f-2d5e6a7b8c9d' })
  jobId!: string;

  /** `RECEIVED` for a new job; the current status when an existing job is returned. */
  @ApiProperty({
    enum: JOB_STATUSES,
    enumName: 'JobStatus',
    example: 'RECEIVED',
    description: '`RECEIVED` for a new job; the current status when an existing job is returned.',
  })
  status!: JobStatus;

  @ApiProperty({ example: '/api/v1/document-jobs/3f1c2b9e-7a4d-4e8b-9c1f-2d5e6a7b8c9d' })
  statusUrl!: string;
}
