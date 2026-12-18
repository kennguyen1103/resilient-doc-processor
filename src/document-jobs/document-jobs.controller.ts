import {
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AppError } from '../common/errors/app-error';
import { DocumentJobsService } from './document-jobs.service';
import { JobStatusResponseDto, toJobStatusResponse } from './dto/job-status-response.dto';
import { UploadDocumentResponseDto } from './dto/upload-document-response.dto';
import { UploadErrorsInterceptor } from './upload-errors.interceptor';
import { fileTypeFromName } from './upload-file-type';

export const DOCUMENT_JOBS_PATH = 'api/v1/document-jobs';

/** Same rule as `X-Request-Id`: short and header-safe. */
const VALID_IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{1,128}$/;

/** The part of multer's file object this controller reads (memory storage). */
interface UploadedFileData {
  readonly originalname: string;
  readonly buffer: Buffer;
}

@Controller(DOCUMENT_JOBS_PATH)
export class DocumentJobsController {
  constructor(private readonly documentJobs: DocumentJobsService) {}

  /**
   * Accepts a document and returns at once; extraction runs in the worker. Multer options
   * (memory storage, size limit) come from `MulterModule` in DocumentJobsModule.
   */
  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @UseInterceptors(UploadErrorsInterceptor, FileInterceptor('file'))
  async upload(
    @UploadedFile() file: UploadedFileData | undefined,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
  ): Promise<UploadDocumentResponseDto> {
    if (!file) throw new AppError('FILE_REQUIRED', HttpStatus.BAD_REQUEST);
    const fileType = fileTypeFromName(file.originalname);
    if (!fileType) throw new AppError('UNSUPPORTED_MEDIA_TYPE', HttpStatus.UNSUPPORTED_MEDIA_TYPE);
    if (idempotencyKey !== undefined && !VALID_IDEMPOTENCY_KEY.test(idempotencyKey)) {
      throw new AppError('INVALID_IDEMPOTENCY_KEY', HttpStatus.BAD_REQUEST);
    }

    const { job } = await this.documentJobs.createJob({
      content: file.buffer,
      originalName: file.originalname,
      fileType,
      idempotencyKey,
    });
    return { jobId: job.id, status: job.status, statusUrl: `/${DOCUMENT_JOBS_PATH}/${job.id}` };
  }

  /** Current state of a job, read from MySQL. */
  @Get(':jobId')
  async getStatus(
    @Param(
      'jobId',
      new ParseUUIDPipe({
        exceptionFactory: () => new AppError('INVALID_JOB_ID', HttpStatus.BAD_REQUEST),
      }),
    )
    jobId: string,
  ): Promise<JobStatusResponseDto> {
    // Job IDs are generated lowercase by randomUUID().
    const job = await this.documentJobs.getJob(jobId.toLowerCase());
    return toJobStatusResponse(job);
  }
}
