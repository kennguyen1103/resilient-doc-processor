import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { DocumentJob } from './document-job.entity';
import { ATTEMPT_OUTCOMES, JOB_STAGES, type AttemptOutcome, type JobStage } from './job-enums';

/** One call to Gemini or the vendor. Gemini metadata columns are NULL for the vendor stage. */
@Entity({ name: 'job_attempts' })
@Index('uq_job_attempts_job_stage_round_attempt', ['jobId', 'stage', 'retryRound', 'attemptNo'], {
  unique: true,
})
export class JobAttempt {
  /** BIGINT: mysql2 returns it as a string. */
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id!: string;

  @Column({ name: 'job_id', type: 'char', length: 36 })
  jobId!: string;

  @ManyToOne(() => DocumentJob, { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
  @JoinColumn({ name: 'job_id', foreignKeyConstraintName: 'fk_job_attempts_job' })
  job?: DocumentJob;

  @Column({ type: 'enum', enum: JOB_STAGES })
  stage!: JobStage;

  /** Manual retry round (T18): 0 for the original run; attempt numbers restart in each round. */
  @Column({ name: 'retry_round', type: 'int', unsigned: true, default: 0 })
  retryRound!: number;

  @Column({ name: 'attempt_no', type: 'int', unsigned: true })
  attemptNo!: number;

  @Column({ type: 'enum', enum: ATTEMPT_OUTCOMES })
  outcome!: AttemptOutcome;

  @Column({ name: 'error_code', type: 'varchar', length: 64, nullable: true })
  errorCode!: string | null;

  @Column({ name: 'http_status', type: 'smallint', unsigned: true, nullable: true })
  httpStatus!: number | null;

  @Column({ name: 'duration_ms', type: 'int', unsigned: true, nullable: true })
  durationMs!: number | null;

  @Column({ name: 'retry_delay_ms', type: 'int', unsigned: true, nullable: true })
  retryDelayMs!: number | null;

  @Column({ name: 'model_version', type: 'varchar', length: 64, nullable: true })
  modelVersion!: string | null;

  @Column({ name: 'response_id', type: 'varchar', length: 128, nullable: true })
  responseId!: string | null;

  @Column({ name: 'prompt_tokens', type: 'int', unsigned: true, nullable: true })
  promptTokens!: number | null;

  @Column({ name: 'output_tokens', type: 'int', unsigned: true, nullable: true })
  outputTokens!: number | null;

  @Column({ name: 'thoughts_tokens', type: 'int', unsigned: true, nullable: true })
  thoughtsTokens!: number | null;

  @Column({
    name: 'created_at',
    type: 'datetime',
    precision: 3,
    default: () => 'CURRENT_TIMESTAMP(3)',
  })
  createdAt!: Date;
}
