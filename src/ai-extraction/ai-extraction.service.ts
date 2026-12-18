import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import type { EntityManager, Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { Clock } from '../common/clock';
import { withCorrelationId } from '../common/correlation/job-correlation';
import { SAFE_MESSAGES } from '../common/errors/safe-messages';
import { LOGGER, type AppLogger } from '../common/logging/logger';
import { AppConfig } from '../config/app-config';
import { DocumentJob } from '../document-jobs/entities/document-job.entity';
import { JobAttempt } from '../document-jobs/entities/job-attempt.entity';
import { statusesAllowedBefore } from '../document-jobs/job-status';
import {
  SUBMISSION_QUEUE,
  submissionQueueJobId,
  type SubmissionJobData,
} from '../queue/queue-names';
import { RetryPolicy } from '../retry/retry-policy';
import { StorageService } from '../storage/storage.service';
import { ClassifiedAiError, type AiErrorCode } from './ports/ai-error';
import {
  DOCUMENT_EXTRACTION_PORT,
  type DocumentExtractionPort,
  type ExtractionResult,
} from './ports/document-extraction.port';

/** What the processor does after a run: nothing more, or re-schedule the queue job. */
export type ExtractionRunResult =
  { readonly action: 'done' } | { readonly action: 'retry'; readonly retryAt: Date };

const DONE: ExtractionRunResult = { action: 'done' };

/** Statuses an extraction run may start from (conditional claim). */
const CLAIMABLE = statusesAllowedBefore('EXTRACTING');

/** Thrown inside a transaction when the conditional update matched no row: roll back, stop. */
class ClaimLostError extends Error {}

/** Columns of a `job_attempts` row that differ per outcome. */
type AttemptValues = Pick<JobAttempt, 'outcome'> &
  Partial<Omit<JobAttempt, 'id' | 'job' | 'jobId' | 'stage' | 'retryRound' | 'attemptNo'>>;

type JobUpdate = QueryDeepPartialEntity<DocumentJob>;

/**
 * One extraction run for one job (ADR-0001): claim the job, call the extraction port once,
 * record the attempt, then finish, fail or ask the processor to re-schedule.
 * MySQL is the source of truth; BullMQ only carries the work.
 */
@Injectable()
export class AiExtractionService {
  constructor(
    @InjectRepository(DocumentJob) private readonly jobs: Repository<DocumentJob>,
    @Inject(DOCUMENT_EXTRACTION_PORT) private readonly extractor: DocumentExtractionPort,
    @InjectQueue(SUBMISSION_QUEUE) private readonly submissionQueue: Queue,
    private readonly storage: StorageService,
    private readonly retryPolicy: RetryPolicy,
    private readonly clock: Clock,
    private readonly config: AppConfig,
    @Inject(LOGGER) private readonly logger: AppLogger,
  ) {}

  async process(jobId: string): Promise<ExtractionRunResult> {
    try {
      return await this.run(jobId);
    } catch (error) {
      if (error instanceof ClaimLostError) {
        this.logger.info({ jobId }, 'extraction skipped, job moved by another run');
        return DONE;
      }
      await this.failUnexpected(jobId, error);
      throw error;
    }
  }

  private async run(jobId: string): Promise<ExtractionRunResult> {
    const current = await this.jobs.findOneBy({ id: jobId });
    if (!current) {
      this.logger.warn({ jobId }, 'extraction skipped, job not found');
      return DONE;
    }
    if (current.status === 'EXTRACTED') {
      // A previous run saved the result but may have died before enqueueing the submission.
      await this.enqueueSubmission(current);
      return DONE;
    }
    if (!CLAIMABLE.includes(current.status)) {
      this.logger.info({ jobId, status: current.status }, 'extraction skipped, job not claimable');
      return DONE;
    }

    const job = await this.claim(jobId);
    if (!job) {
      this.logger.info({ jobId }, 'extraction skipped, job not claimable');
      return DONE;
    }
    const deadlineAt = job.extractionDeadlineAt as Date;
    const attemptNo = job.attemptCount + 1;

    const timeLeftMs = deadlineAt.getTime() - this.clock.now().getTime();
    if (timeLeftMs <= 0) {
      await this.fail(job, 'AI_DEADLINE_EXCEEDED');
      return DONE;
    }

    const content = await this.storage.read(job.storagePath);
    const timeoutMs = Math.max(1, Math.min(this.config.gemini.callTimeoutMs, timeLeftMs));
    const startedAt = performance.now();
    try {
      const result = await this.extractor.extract(
        { content, mimeType: job.mimeType },
        { timeoutMs, context: { jobId, attemptNo } },
      );
      const durationMs = Math.round(performance.now() - startedAt);
      await this.succeed(job, attemptNo, durationMs, result);
      return DONE;
    } catch (error) {
      if (!(error instanceof ClassifiedAiError)) throw error;
      const durationMs = Math.round(performance.now() - startedAt);
      return this.handleFailure(job, attemptNo, durationMs, error);
    }
  }

  /**
   * RECEIVED/EXTRACTING -> EXTRACTING, setting the stage deadline on the first run only.
   * Returns the claimed row, or null when another run moved the job first.
   */
  private async claim(jobId: string): Promise<DocumentJob | null> {
    const deadlineAt = new Date(
      this.clock.now().getTime() + this.config.queue.extractionDeadlineMs,
    );
    const result = await this.jobs
      .createQueryBuilder()
      .update(DocumentJob)
      .set({
        status: 'EXTRACTING',
        extractionDeadlineAt: () => 'COALESCE(extraction_deadline_at, :deadlineAt)',
      })
      .setParameter('deadlineAt', deadlineAt)
      .where('id = :jobId', { jobId })
      .andWhere('status IN (:...statuses)', { statuses: CLAIMABLE })
      .execute();
    if (!result.affected) return null;
    return this.jobs.findOneBy({ id: jobId, status: 'EXTRACTING' });
  }

  private async succeed(
    job: DocumentJob,
    attemptNo: number,
    durationMs: number,
    { extraction, meta }: ExtractionResult,
  ): Promise<void> {
    await this.jobs.manager.transaction(async (em) => {
      await this.updateExtracting(em, job.id, {
        status: 'EXTRACTED',
        // The JSON column is typed `unknown`; TypeORM's deep-partial type cannot express that.
        extractionResult: extraction as JobUpdate['extractionResult'],
        attemptCount: attemptNo,
        nextRetryAt: null,
        errorCode: null,
        errorMessage: null,
        failedStage: null,
      });
      await this.insertAttempt(em, job, attemptNo, {
        outcome: 'SUCCESS',
        durationMs,
        modelVersion: meta.modelVersion,
        responseId: meta.responseId,
        promptTokens: meta.promptTokens,
        outputTokens: meta.outputTokens,
        thoughtsTokens: meta.thoughtsTokens,
      });
    });
    this.logger.info({ jobId: job.id, attemptNo, durationMs, status: 'EXTRACTED' }, 'extracted');
    await this.enqueueSubmission(job);
  }

  private async handleFailure(
    job: DocumentJob,
    attemptNo: number,
    durationMs: number,
    error: ClassifiedAiError,
  ): Promise<ExtractionRunResult> {
    const decision = this.retryPolicy.decide({
      error,
      attemptNo,
      deadlineAt: job.extractionDeadlineAt ?? undefined,
    });
    const attempt = {
      errorCode: error.code,
      httpStatus: error.httpStatus ?? null,
      durationMs,
    };
    const log = { jobId: job.id, attemptNo, errorCode: error.code, durationMs };

    if (decision.action === 'retry') {
      await this.jobs.manager.transaction(async (em) => {
        await this.updateExtracting(em, job.id, {
          attemptCount: attemptNo,
          nextRetryAt: decision.retryAt,
          errorCode: error.code,
        });
        await this.insertAttempt(em, job, attemptNo, {
          ...attempt,
          outcome: 'RETRY_SCHEDULED',
          retryDelayMs: decision.delayMs,
        });
      });
      this.logger.warn(
        { ...log, retryDelayMs: decision.delayMs, nextRetryAt: decision.retryAt.toISOString() },
        'extraction attempt failed, retry scheduled',
      );
      return { action: 'retry', retryAt: decision.retryAt };
    }

    const code: AiErrorCode =
      decision.reason === 'DEADLINE_EXCEEDED' ? 'AI_DEADLINE_EXCEEDED' : error.code;
    await this.fail(job, code, { attemptNo, values: { ...attempt, outcome: 'FAILED' } });
    this.logger.warn({ ...log, reason: decision.reason }, 'extraction attempt failed, no retry');
    return DONE;
  }

  /** EXTRACTING -> FAILED with a safe message; records the attempt when there was a call. */
  private async fail(
    job: DocumentJob,
    code: AiErrorCode,
    attempt?: { attemptNo: number; values: AttemptValues },
  ): Promise<void> {
    await this.jobs.manager.transaction(async (em) => {
      await this.updateExtracting(em, job.id, {
        status: 'FAILED',
        failedStage: 'EXTRACTION',
        errorCode: code,
        errorMessage: SAFE_MESSAGES[code],
        nextRetryAt: null,
        ...(attempt ? { attemptCount: attempt.attemptNo } : {}),
      });
      if (attempt) await this.insertAttempt(em, job, attempt.attemptNo, attempt.values);
    });
    this.logger.warn({ jobId: job.id, errorCode: code, status: 'FAILED' }, 'extraction failed');
  }

  /** Conditional update of a job this run holds; rolls back if the job is no longer EXTRACTING. */
  private async updateExtracting(
    em: EntityManager,
    jobId: string,
    values: JobUpdate,
  ): Promise<void> {
    const result = await em.update(DocumentJob, { id: jobId, status: 'EXTRACTING' }, values);
    if (!result.affected) throw new ClaimLostError();
  }

  /** `attemptNo` counts within the job's current manual retry round (T18). */
  private async insertAttempt(
    em: EntityManager,
    job: DocumentJob,
    attemptNo: number,
    values: AttemptValues,
  ): Promise<void> {
    await em.insert(JobAttempt, {
      jobId: job.id,
      stage: 'EXTRACTION',
      retryRound: job.manualRetryCount,
      attemptNo,
      createdAt: this.clock.now(),
      ...values,
    });
  }

  /**
   * Idempotent within a round: the deterministic job ID means a second add is ignored by BullMQ.
   * The ID includes the manual retry round once it is above 0 (T18).
   */
  private async enqueueSubmission(job: DocumentJob): Promise<void> {
    const jobId = job.id;
    await this.submissionQueue.add('submit', withCorrelationId<SubmissionJobData>({ jobId }), {
      jobId: submissionQueueJobId(jobId, job.manualRetryCount),
    });
    this.logger.info({ jobId, retryRound: job.manualRetryCount }, 'submission enqueued');
  }

  /**
   * A failure that is not a classified extraction error (missing file, bug, database error):
   * mark the job FAILED so it is not left in EXTRACTING; recoverable with the manual retry.
   * Best effort: if the database is the problem, this fails too and is only logged.
   */
  private async failUnexpected(jobId: string, error: unknown): Promise<void> {
    this.logger.error(
      { jobId, errorCode: 'INTERNAL_ERROR', cause: errorName(error) },
      'extraction failed unexpectedly',
    );
    try {
      await this.jobs.update(
        { id: jobId, status: 'EXTRACTING' },
        {
          status: 'FAILED',
          failedStage: 'EXTRACTION',
          errorCode: 'INTERNAL_ERROR',
          errorMessage: SAFE_MESSAGES.INTERNAL_ERROR,
          nextRetryAt: null,
        },
      );
    } catch (updateError) {
      this.logger.error(
        { jobId, cause: errorName(updateError) },
        'could not mark job FAILED after an unexpected error',
      );
    }
  }
}

/** A loggable name for an error: its code or class name, never its message. */
function errorName(error: unknown): string {
  if (error && typeof error === 'object') {
    const { code, name } = error as { code?: unknown; name?: unknown };
    if (typeof code === 'string' && code) return code;
    if (typeof name === 'string' && name) return name;
  }
  return 'UNKNOWN';
}
