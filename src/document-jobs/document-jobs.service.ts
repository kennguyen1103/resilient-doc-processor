import { createHash, randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { InjectQueue } from '@nestjs/bullmq';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { type FindOptionsWhere, QueryFailedError, type Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { withCorrelationId } from '../common/correlation/job-correlation';
import { AppError } from '../common/errors/app-error';
import { SAFE_MESSAGES } from '../common/errors/safe-messages';
import { LOGGER, type AppLogger } from '../common/logging/logger';
import { AppConfig } from '../config/app-config';
import {
  EXTRACTION_QUEUE,
  extractionQueueJobId,
  SUBMISSION_QUEUE,
  submissionQueueJobId,
  type ExtractionJobData,
  type SubmissionJobData,
} from '../queue/queue-names';
import { StorageService } from '../storage/storage.service';
import { DocumentJob } from './entities/document-job.entity';
import { isManuallyRetryable, type JobStatus } from './job-status';
import type { UploadFileType } from './upload-file-type';

export interface CreateJobInput {
  readonly content: Buffer;
  readonly originalName: string;
  readonly fileType: UploadFileType;
  readonly idempotencyKey?: string;
}

export interface CreateJobResult {
  readonly job: DocumentJob;
  /** True when an existing job was returned instead of creating one. */
  readonly replayed: boolean;
}

/** Where to put a job back when its enqueue fails: the conditional update that marks it FAILED. */
interface EnqueueFailure {
  readonly where: FindOptionsWhere<DocumentJob>;
  readonly values?: QueryDeepPartialEntity<DocumentJob>;
}

class EnqueueTimeoutError extends Error {
  readonly code = 'ENQUEUE_TIMEOUT';
}

@Injectable()
export class DocumentJobsService {
  constructor(
    @InjectRepository(DocumentJob) private readonly jobs: Repository<DocumentJob>,
    @InjectQueue(EXTRACTION_QUEUE) private readonly extractionQueue: Queue,
    @InjectQueue(SUBMISSION_QUEUE) private readonly submissionQueue: Queue,
    private readonly storage: StorageService,
    private readonly config: AppConfig,
    @Inject(LOGGER) private readonly logger: AppLogger,
  ) {}

  /**
   * Stores the file, inserts the job as RECEIVED and enqueues `extract-<jobId>`.
   * Idempotent on the Idempotency-Key and on the file's SHA-256: either one matching an
   * existing job returns that job, whatever its status, without storing or enqueueing again.
   */
  async createJob(input: CreateJobInput): Promise<CreateJobResult> {
    // TEMPORARY (manual testing, do not commit): salt the checksum so the same file can be
    // uploaded again as a new job. Revert with `git checkout src/document-jobs/document-jobs.service.ts`.
    const checksum = createHash('sha256').update(input.content).update(randomUUID()).digest('hex');
    const existing = await this.findExisting(input.idempotencyKey, checksum);
    if (existing) return this.replay(existing);

    const storagePath = await this.storage.save(input.content, input.fileType.extension);
    const values = {
      id: randomUUID(),
      status: 'RECEIVED' as const,
      originalFilename: basename(input.originalName).slice(0, 255),
      mimeType: input.fileType.mimeType,
      sizeBytes: input.content.length,
      storagePath,
      checksum,
      idempotencyKey: input.idempotencyKey ?? null,
    } satisfies Partial<DocumentJob>;

    try {
      await this.jobs.insert(values);
    } catch (error) {
      await this.storage.delete(storagePath);
      if (isDuplicateEntry(error)) {
        // A concurrent upload with the same key or content won the insert.
        const winner = await this.findExisting(input.idempotencyKey, checksum);
        if (winner) return this.replay(winner);
      }
      throw error;
    }

    const job = this.jobs.create(values);
    await this.enqueue(
      job.id,
      () =>
        this.extractionQueue.add(
          'extract',
          withCorrelationId<ExtractionJobData>({ jobId: job.id }),
          { jobId: extractionQueueJobId(job.id) },
        ),
      { where: { id: job.id, status: 'RECEIVED' } },
    );
    this.logger.info(
      { jobId: job.id, mimeType: job.mimeType, sizeBytes: job.sizeBytes },
      'document job created',
    );
    return { job, replayed: false };
  }

  /** The job as stored in MySQL, the source of truth for its status. */
  async getJob(jobId: string): Promise<DocumentJob> {
    const job = await this.jobs.findOneBy({ id: jobId });
    if (!job) throw new AppError('JOB_NOT_FOUND', HttpStatus.NOT_FOUND);
    return job;
  }

  /**
   * Manual retry (T18): restarts a FAILED job in a new retry round from the stage that failed.
   * Extraction (or no stage, when the upload could not be enqueued) goes back to RECEIVED with a
   * fresh deadline; submission goes back to EXTRACTED and reuses the saved extraction, so Gemini
   * is not called again and the vendor gets the same Idempotency-Key.
   *
   * The update is conditional on FAILED and on the round read here, so of two concurrent
   * requests exactly one wins and the other gets 409.
   */
  async retryJob(jobId: string): Promise<DocumentJob> {
    const failed = await this.getJob(jobId);
    if (!isManuallyRetryable(failed)) {
      throw new AppError('JOB_NOT_RETRYABLE', HttpStatus.CONFLICT);
    }
    const fromSubmission = failed.failedStage === 'SUBMISSION';
    const status: JobStatus = fromSubmission ? 'EXTRACTED' : 'RECEIVED';
    const round = failed.manualRetryCount + 1;

    // A FAILED job only leaves FAILED through this update, which also moves the round, so
    // matching the round read above means the error code checked above is still current.
    const claimed = await this.jobs.update(
      { id: jobId, status: 'FAILED', manualRetryCount: failed.manualRetryCount },
      {
        status,
        manualRetryCount: round,
        attemptCount: 0,
        nextRetryAt: null,
        errorCode: null,
        errorMessage: null,
        failedStage: null,
        // NULL: the extraction claim sets a new deadline on the first run of this round.
        ...(fromSubmission ? {} : { extractionDeadlineAt: null }),
      },
    );
    if (!claimed.affected) throw new AppError('JOB_NOT_RETRYABLE', HttpStatus.CONFLICT);

    this.logger.info(
      {
        jobId,
        previousErrorCode: failed.errorCode,
        failedStage: failed.failedStage,
        retryRound: round,
        status,
      },
      'manual retry accepted',
    );
    const job = await this.getJob(jobId);

    const data = withCorrelationId<ExtractionJobData & SubmissionJobData>({ jobId });
    await this.enqueue(
      jobId,
      () =>
        fromSubmission
          ? this.submissionQueue.add('submit', data, { jobId: submissionQueueJobId(jobId, round) })
          : this.extractionQueue.add('extract', data, {
              jobId: extractionQueueJobId(jobId, round),
            }),
      // The stage is kept, so the next retry still starts where the job failed.
      {
        where: { id: jobId, status, manualRetryCount: round },
        values: { failedStage: failed.failedStage },
      },
    );
    return job;
  }

  private async findExisting(
    idempotencyKey: string | undefined,
    checksum: string,
  ): Promise<{ job: DocumentJob; matchedBy: 'idempotency_key' | 'checksum' } | null> {
    if (idempotencyKey !== undefined) {
      const byKey = await this.jobs.findOneBy({ idempotencyKey });
      if (byKey) return { job: byKey, matchedBy: 'idempotency_key' };
    }
    const byChecksum = await this.jobs.findOneBy({ checksum });
    return byChecksum ? { job: byChecksum, matchedBy: 'checksum' } : null;
  }

  private replay(found: { job: DocumentJob; matchedBy: string }): CreateJobResult {
    this.logger.info(
      { jobId: found.job.id, status: found.job.status, matchedBy: found.matchedBy },
      'existing document job returned',
    );
    return { job: found.job, replayed: true };
  }

  /**
   * On failure the job becomes FAILED / QUEUE_UNAVAILABLE through `failure`'s conditional
   * update, so no job is left waiting without a queue entry, and the client gets 503. If an add
   * that timed out reaches Redis later, the worker skips it because the job is no longer claimable.
   */
  private async enqueue(
    jobId: string,
    add: () => Promise<unknown>,
    failure: EnqueueFailure,
  ): Promise<void> {
    const startedAt = performance.now();
    try {
      await this.withTimeout(add());
    } catch (error) {
      this.logger.error(
        {
          jobId,
          errorCode: 'QUEUE_UNAVAILABLE',
          cause: errorCode(error),
          durationMs: Math.round(performance.now() - startedAt),
        },
        'enqueue failed, job marked FAILED',
      );
      await this.jobs.update(failure.where, {
        status: 'FAILED',
        errorCode: 'QUEUE_UNAVAILABLE',
        errorMessage: SAFE_MESSAGES.QUEUE_UNAVAILABLE,
        ...failure.values,
      });
      throw new AppError('SERVICE_UNAVAILABLE', HttpStatus.SERVICE_UNAVAILABLE, { cause: error });
    }
  }

  private withTimeout<T>(promise: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new EnqueueTimeoutError()),
        this.config.queue.enqueueTimeoutMs,
      );
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }
}

function isDuplicateEntry(error: unknown): boolean {
  return (
    error instanceof QueryFailedError &&
    (error.driverError as { code?: unknown } | undefined)?.code === 'ER_DUP_ENTRY'
  );
}

function errorCode(error: unknown): string {
  if (error && typeof error === 'object') {
    const { code, name } = error as { code?: unknown; name?: unknown };
    if (typeof code === 'string' && code) return code;
    if (typeof name === 'string' && name) return name;
  }
  return 'UNKNOWN';
}
