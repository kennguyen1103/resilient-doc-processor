import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { DocumentJob } from '../../document-jobs/entities/document-job.entity';

/** State of one send to the vendor (ADR-0002). */
export const SUBMISSION_STATUSES = ['SENDING', 'CONFIRMED', 'REJECTED'] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

/**
 * One row per send to the vendor, written with status SENDING before the HTTP call
 * (ADR-0002). Rows left in SENDING are the input of the future reconciliation feature.
 */
@Entity({ name: 'vendor_submissions' })
@Index('uq_vendor_submissions_job_attempt', ['jobId', 'attemptNo'], { unique: true })
@Index('idx_vendor_submissions_status_sent_at', ['status', 'sentAt'])
export class VendorSubmission {
  /** BIGINT: mysql2 returns it as a string. */
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id!: string;

  @Column({ name: 'job_id', type: 'char', length: 36 })
  jobId!: string;

  @ManyToOne(() => DocumentJob, { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
  @JoinColumn({ name: 'job_id', foreignKeyConstraintName: 'fk_vendor_submissions_job' })
  job?: DocumentJob;

  /** Sent as the `Idempotency-Key` header; equals the job ID, so it repeats on every send. */
  @Column({ name: 'idempotency_key', type: 'varchar', length: 64 })
  idempotencyKey!: string;

  @Column({ name: 'attempt_no', type: 'int', unsigned: true })
  attemptNo!: number;

  @Column({ type: 'enum', enum: SUBMISSION_STATUSES, default: 'SENDING' })
  status!: SubmissionStatus;

  /** Exactly what was sent. Sensitive: never log it. */
  @Column({ type: 'json' })
  payload!: unknown;

  /** SHA-256 hex of the payload, for reconciliation. */
  @Column({ name: 'payload_hash', type: 'char', length: 64 })
  payloadHash!: string;

  /** Version of the extraction-to-vendor mapping. */
  @Column({ name: 'payload_version', type: 'varchar', length: 16 })
  payloadVersion!: string;

  @Column({ name: 'http_status', type: 'smallint', unsigned: true, nullable: true })
  httpStatus!: number | null;

  @Column({ name: 'vendor_reference', type: 'varchar', length: 128, nullable: true })
  vendorReference!: string | null;

  @Column({ name: 'error_code', type: 'varchar', length: 64, nullable: true })
  errorCode!: string | null;

  @Column({ name: 'sent_at', type: 'datetime', precision: 3 })
  sentAt!: Date;

  @Column({ name: 'completed_at', type: 'datetime', precision: 3, nullable: true })
  completedAt!: Date | null;
}
