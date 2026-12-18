import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { EntityManager, Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import type { Extraction } from '../ai-extraction/ai-extraction.schema';
import { Clock } from '../common/clock';
import { SAFE_MESSAGES } from '../common/errors/safe-messages';
import { LOGGER, type AppLogger } from '../common/logging/logger';
import { AppConfig } from '../config/app-config';
import { DocumentJob } from '../document-jobs/entities/document-job.entity';
import { JobAttempt } from '../document-jobs/entities/job-attempt.entity';
import { statusesAllowedBefore } from '../document-jobs/job-status';
import { RetryPolicy } from '../retry/retry-policy';
import { VendorSubmission } from './entities/vendor-submission.entity';
import { ClassifiedVendorError } from './ports/vendor-error';
import {
  VENDOR_PORT,
  type VendorPort,
  type VendorPayload,
  type VendorSubmitResult,
} from './ports/vendor.port';

/** What the processor does after a run: nothing more, or re-schedule the queue job. */
export type SubmissionRunResult =
  { readonly action: 'done' } | { readonly action: 'retry'; readonly retryAt: Date };

const DONE: SubmissionRunResult = { action: 'done' };

/** Statuses a submission run may start from (conditional claim). */
const CLAIMABLE = statusesAllowedBefore('SUBMITTING');

/** Thrown inside a transaction when the conditional update matched no row: roll back, stop. */
class ClaimLostError extends Error {}

/** Columns of a `job_attempts` row that differ per outcome. */
type AttemptValues = Pick<JobAttempt, 'outcome'> &
  Partial<Pick<JobAttempt, 'errorCode' | 'httpStatus' | 'durationMs' | 'retryDelayMs'>>;

/** The write-ahead row of the current send. */
interface Send {
  readonly job: DocumentJob;
  /** Attempt within the job's current manual retry round (T18): what RetryPolicy counts. */
  readonly attemptNo: number;
  readonly submissionId: string;
  readonly payload: VendorPayload;
}

/**
 * One submission run for one job (ADR-0002): claim the job, write the `vendor_submissions` row
 * ahead of the call, send once with `Idempotency-Key = jobId`, then complete, fail or ask the
 * processor to re-schedule. The extraction result is never touched; Gemini is never called.
 */
@Injectable()
export class VendorSubmissionService {
  constructor(
    @InjectRepository(DocumentJob) private readonly jobs: Repository<DocumentJob>,
    @InjectRepository(VendorSubmission) private readonly submissions: Repository<VendorSubmission>,
    @Inject(VENDOR_PORT) private readonly vendor: VendorPort,
    private readonly retryPolicy: RetryPolicy,
    private readonly clock: Clock,
    private readonly config: AppConfig,
    @Inject(LOGGER) private readonly logger: AppLogger,
  ) {}

  async process(jobId: string): Promise<SubmissionRunResult> {
    try {
      return await this.run(jobId);
    } catch (error) {
      if (error instanceof ClaimLostError) {
        this.logger.info({ jobId }, 'submission skipped, job moved by another run');
        return DONE;
      }
      await this.failUnexpected(jobId, error);
      throw error;
    }
  }

  private async run(jobId: string): Promise<SubmissionRunResult> {
    const current = await this.jobs.findOneBy({ id: jobId });
    if (!current) {
      this.logger.warn({ jobId }, 'submission skipped, job not found');
      return DONE;
    }
    if (!CLAIMABLE.includes(current.status)) {
      this.logger.info({ jobId, status: current.status }, 'submission skipped, job not claimable');
      return DONE;
    }
    const job = await this.claim(jobId);
    if (!job) {
      this.logger.info({ jobId }, 'submission skipped, job not claimable');
      return DONE;
    }

    const send = await this.writeAhead(job);
    const startedAt = performance.now();
    try {
      const result = await this.vendor.submit(jobId, send.payload, {
        timeoutMs: this.config.vendor.timeoutMs,
      });
      await this.succeed(send, Math.round(performance.now() - startedAt), result);
      return DONE;
    } catch (error) {
      if (!(error instanceof ClassifiedVendorError)) throw error;
      return this.handleFailure(send, Math.round(performance.now() - startedAt), error);
    }
  }

  /** EXTRACTED/SUBMITTING -> SUBMITTING. Returns the claimed row, or null when another run won. */
  private async claim(jobId: string): Promise<DocumentJob | null> {
    const result = await this.jobs
      .createQueryBuilder()
      .update(DocumentJob)
      .set({ status: 'SUBMITTING' })
      .where('id = :jobId', { jobId })
      .andWhere('status IN (:...statuses)', { statuses: CLAIMABLE })
      .execute();
    if (!result.affected) return null;
    return this.jobs.findOneBy({ id: jobId, status: 'SUBMITTING' });
  }

  /**
   * Inserts the SENDING row (payload, hash, mapping version) and commits it before the call, so
   * a send whose outcome is unknown is always on record. Both numbers continue from the rows
   * already stored, so they survive restarts:
   * - the send number (`vendor_submissions.attempt_no`) counts every send of the job; its unique
   *   (job_id, attempt_no) index stops two runs from recording the same send;
   * - the attempt number counts the submission attempts of the current manual retry round, so a
   *   manual retry gets a fresh set of attempts (T18).
   */
  private async writeAhead(job: DocumentJob): Promise<Send> {
    const { payload, payloadVersion } = this.vendor.preparePayload(
      job.extractionResult as Extraction,
    );
    const sendNo = ((await this.submissions.maximum('attemptNo', { jobId: job.id })) ?? 0) + 1;
    const lastAttemptNo = await this.jobs.manager.getRepository(JobAttempt).maximum('attemptNo', {
      jobId: job.id,
      stage: 'SUBMISSION',
      retryRound: job.manualRetryCount,
    });
    const attemptNo = (lastAttemptNo ?? 0) + 1;
    const inserted = await this.submissions.insert({
      jobId: job.id,
      idempotencyKey: job.id,
      attemptNo: sendNo,
      status: 'SENDING',
      payload,
      payloadHash: createHash('sha256').update(JSON.stringify(payload)).digest('hex'),
      payloadVersion,
      sentAt: this.clock.now(),
    });
    return { job, attemptNo, submissionId: String(inserted.identifiers[0].id), payload };
  }

  private async succeed(
    send: Send,
    durationMs: number,
    { vendorReference, httpStatus, duplicate }: VendorSubmitResult,
  ): Promise<void> {
    const { job, attemptNo, submissionId } = send;
    await this.jobs.manager.transaction(async (em) => {
      await this.updateSubmitting(em, job.id, {
        status: 'COMPLETED',
        vendorReference,
        attemptCount: attemptNo,
        nextRetryAt: null,
        errorCode: null,
        errorMessage: null,
        failedStage: null,
      });
      await em.update(
        VendorSubmission,
        { id: submissionId },
        {
          status: 'CONFIRMED',
          httpStatus,
          vendorReference,
          completedAt: this.clock.now(),
        },
      );
      await this.insertAttempt(em, job, attemptNo, {
        outcome: 'SUCCESS',
        httpStatus,
        durationMs,
      });
    });
    this.logger.info(
      { jobId: job.id, attemptNo, httpStatus, duplicate, durationMs, status: 'COMPLETED' },
      'submitted',
    );
  }

  private async handleFailure(
    send: Send,
    durationMs: number,
    error: ClassifiedVendorError,
  ): Promise<SubmissionRunResult> {
    const { job, attemptNo, submissionId } = send;
    const decision = this.retryPolicy.decide({ error, attemptNo });
    const httpStatus = error.httpStatus ?? null;
    const log = { jobId: job.id, attemptNo, errorCode: error.code, httpStatus, durationMs };

    if (decision.action === 'retry') {
      await this.jobs.manager.transaction(async (em) => {
        await this.updateSubmitting(em, job.id, {
          attemptCount: attemptNo,
          nextRetryAt: decision.retryAt,
          errorCode: error.code,
        });
        // The row stays SENDING: the outcome may be unknown (ADR-0002).
        await em.update(
          VendorSubmission,
          { id: submissionId },
          {
            httpStatus,
            errorCode: error.code,
          },
        );
        await this.insertAttempt(em, job, attemptNo, {
          outcome: 'RETRY_SCHEDULED',
          errorCode: error.code,
          httpStatus,
          durationMs,
          retryDelayMs: decision.delayMs,
        });
      });
      this.logger.warn(
        { ...log, retryDelayMs: decision.delayMs, nextRetryAt: decision.retryAt.toISOString() },
        'submission attempt failed, retry scheduled',
      );
      return { action: 'retry', retryAt: decision.retryAt };
    }

    await this.jobs.manager.transaction(async (em) => {
      await this.updateSubmitting(em, job.id, {
        status: 'FAILED',
        failedStage: 'SUBMISSION',
        errorCode: error.code,
        errorMessage: SAFE_MESSAGES[error.code],
        attemptCount: attemptNo,
        nextRetryAt: null,
      });
      // REJECTED only when the vendor answered with a refusal; a send that ran out of retries
      // has an unknown outcome and stays SENDING for the future reconciliation (ADR-0002).
      await em.update(
        VendorSubmission,
        { id: submissionId },
        {
          ...(error.retryable ? {} : { status: 'REJECTED' as const }),
          httpStatus,
          errorCode: error.code,
          completedAt: error.retryable ? null : this.clock.now(),
        },
      );
      await this.insertAttempt(em, job, attemptNo, {
        outcome: 'FAILED',
        errorCode: error.code,
        httpStatus,
        durationMs,
      });
    });
    this.logger.warn(
      { ...log, reason: decision.reason, status: 'FAILED' },
      'submission failed, no retry',
    );
    return DONE;
  }

  /** Conditional update of a job this run holds; rolls back if the job is no longer SUBMITTING. */
  private async updateSubmitting(
    em: EntityManager,
    jobId: string,
    values: QueryDeepPartialEntity<DocumentJob>,
  ): Promise<void> {
    const result = await em.update(DocumentJob, { id: jobId, status: 'SUBMITTING' }, values);
    if (!result.affected) throw new ClaimLostError();
  }

  private async insertAttempt(
    em: EntityManager,
    job: DocumentJob,
    attemptNo: number,
    values: AttemptValues,
  ): Promise<void> {
    await em.insert(JobAttempt, {
      jobId: job.id,
      stage: 'SUBMISSION',
      retryRound: job.manualRetryCount,
      attemptNo,
      createdAt: this.clock.now(),
      ...values,
    });
  }

  /**
   * A failure that is not a classified vendor error (bug, database error): mark the job FAILED
   * at SUBMISSION so it is not left in SUBMITTING; the extraction is kept for the manual retry.
   * Best effort: if the database is the problem, this fails too and is only logged.
   */
  private async failUnexpected(jobId: string, error: unknown): Promise<void> {
    this.logger.error(
      { jobId, errorCode: 'INTERNAL_ERROR', cause: errorName(error) },
      'submission failed unexpectedly',
    );
    try {
      await this.jobs.update(
        { id: jobId, status: 'SUBMITTING' },
        {
          status: 'FAILED',
          failedStage: 'SUBMISSION',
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
