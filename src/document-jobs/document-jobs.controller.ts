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
import {
  ApiAcceptedResponse,
  ApiBody,
  ApiConsumes,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { AppError } from '../common/errors/app-error';
import { ApiErrorResponse } from '../common/errors/error-response.dto';
import { DocumentJobsService } from './document-jobs.service';
import { JobStatusResponseDto, toJobStatusResponse } from './dto/job-status-response.dto';
import { UploadDocumentResponseDto } from './dto/upload-document-response.dto';
import { UploadErrorsInterceptor } from './upload-errors.interceptor';
import { fileTypeFromName } from './upload-file-type';

export const DOCUMENT_JOBS_PATH = 'api/v1/document-jobs';

/** Same rule as `X-Request-Id`: short and header-safe. */
const VALID_IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{1,128}$/;

/** `:jobId` must be a UUID; anything else is `400 INVALID_JOB_ID`. */
const jobIdPipe = (): ParseUUIDPipe =>
  new ParseUUIDPipe({
    exceptionFactory: () => new AppError('INVALID_JOB_ID', HttpStatus.BAD_REQUEST),
  });

/** The part of multer's file object this controller reads (memory storage). */
interface UploadedFileData {
  readonly originalname: string;
  readonly buffer: Buffer;
}

@ApiTags('document-jobs')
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
  @ApiOperation({
    summary: 'Upload a document',
    description:
      'Accepts a `.pdf`, `.png`, `.jpg` or `.jpeg` file (type decided by the file name extension) ' +
      'and returns at once. An upload with a known `Idempotency-Key` or identical content ' +
      'returns the existing job instead of creating a new one.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Repeated uploads with the same key return the same job.',
    schema: { type: 'string', pattern: VALID_IDEMPOTENCY_KEY.source, maxLength: 128 },
  })
  @ApiAcceptedResponse({
    description: 'Job created, or the existing job for the same key or content.',
    type: UploadDocumentResponseDto,
  })
  @ApiErrorResponse(HttpStatus.BAD_REQUEST, ['FILE_REQUIRED', 'INVALID_IDEMPOTENCY_KEY'])
  @ApiErrorResponse(HttpStatus.PAYLOAD_TOO_LARGE, ['FILE_TOO_LARGE'])
  @ApiErrorResponse(HttpStatus.UNSUPPORTED_MEDIA_TYPE, ['UNSUPPORTED_MEDIA_TYPE'])
  @ApiErrorResponse(HttpStatus.SERVICE_UNAVAILABLE, ['SERVICE_UNAVAILABLE'])
  @ApiErrorResponse(HttpStatus.INTERNAL_SERVER_ERROR, ['INTERNAL_ERROR'])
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
  @ApiOperation({ summary: 'Get job status' })
  @ApiParam({ name: 'jobId', format: 'uuid' })
  @ApiOkResponse({ type: JobStatusResponseDto })
  @ApiErrorResponse(HttpStatus.BAD_REQUEST, ['INVALID_JOB_ID'])
  @ApiErrorResponse(HttpStatus.NOT_FOUND, ['JOB_NOT_FOUND'])
  @ApiErrorResponse(HttpStatus.INTERNAL_SERVER_ERROR, ['INTERNAL_ERROR'])
  async getStatus(@Param('jobId', jobIdPipe()) jobId: string): Promise<JobStatusResponseDto> {
    // Job IDs are generated lowercase by randomUUID().
    const job = await this.documentJobs.getJob(jobId.toLowerCase());
    return toJobStatusResponse(job);
  }

  /** Restarts a FAILED job from the stage that failed, in a new retry round (T18). */
  @Post(':jobId/retry')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Retry a failed job',
    description:
      'Restarts a `FAILED` job from the stage that failed. Extraction restarts with a new ' +
      'deadline; submission reuses the saved extraction and the same vendor idempotency key. ' +
      'Jobs failed with `AI_REJECTED` or `VENDOR_REJECTED` cannot be retried. No request body.',
  })
  @ApiParam({ name: 'jobId', format: 'uuid' })
  @ApiAcceptedResponse({
    description: 'Retry accepted; the job in its new status (same body as GET).',
    type: JobStatusResponseDto,
  })
  @ApiErrorResponse(HttpStatus.BAD_REQUEST, ['INVALID_JOB_ID'])
  @ApiErrorResponse(HttpStatus.NOT_FOUND, ['JOB_NOT_FOUND'])
  @ApiErrorResponse(HttpStatus.CONFLICT, ['JOB_NOT_RETRYABLE'])
  @ApiErrorResponse(HttpStatus.SERVICE_UNAVAILABLE, ['SERVICE_UNAVAILABLE'])
  @ApiErrorResponse(HttpStatus.INTERNAL_SERVER_ERROR, ['INTERNAL_ERROR'])
  async retry(@Param('jobId', jobIdPipe()) jobId: string): Promise<JobStatusResponseDto> {
    const job = await this.documentJobs.retryJob(jobId.toLowerCase());
    return toJobStatusResponse(job);
  }
}
