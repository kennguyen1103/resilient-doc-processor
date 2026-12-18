# T05 Database schema and migrations

- **Depends on:** [T04](T04-docker-image-and-compose.md)
- **ADRs:** [ADR-0002](../adr/0002-vendor-submission-tracking.md)
- **Status:** Not started

TypeORM data source and migrations in `src/database/` (no `synchronize`). Entities live in the feature module that owns them: `document_jobs` and `job_attempts` in `src/document-jobs/`, `vendor_submissions` in `src/vendor-submission/`. Services use TypeORM repositories directly, with no repository interfaces.

`document_jobs`

- `id` CHAR(36) PK (UUID v4), `status` ENUM(RECEIVED, EXTRACTING, EXTRACTED, SUBMITTING, COMPLETED, FAILED)
- `original_filename`, `mime_type`, `size_bytes`, `storage_path`
- `idempotency_key` VARCHAR(128) NULL UNIQUE
- `extraction` JSON NULL, `extraction_deadline_at` DATETIME(3) NULL
- `attempt_count` INT, `next_retry_at` DATETIME(3) NULL
- `failed_stage` ENUM(EXTRACTION, SUBMISSION) NULL, `error_code` VARCHAR(64) NULL, `error_message` VARCHAR(255) NULL (safe text only)
- `vendor_reference` VARCHAR(128) NULL
- `created_at`, `updated_at`; index on (`status`, `updated_at`)

`job_attempts` (one row per call to Gemini or the vendor)

- `id` BIGINT PK, `job_id` FK, `stage` ENUM(EXTRACTION, SUBMISSION), `attempt_no`
- `outcome` ENUM(SUCCESS, RETRY_SCHEDULED, FAILED), `error_code`, `http_status`, `duration_ms`, `retry_delay_ms`
- `model_version`, `response_id`, `prompt_tokens`, `output_tokens`, `thoughts_tokens` (NULL for the vendor stage)
- `created_at`; UNIQUE (`job_id`, `stage`, `attempt_no`)

`vendor_submissions` (ADR-0002, one row per send)

- `id` BIGINT PK, `job_id` FK, `idempotency_key` (= job ID), `attempt_no`
- `status` ENUM(SENDING, CONFIRMED, REJECTED)
- `payload` JSON, `payload_hash` CHAR(64) (SHA-256), `payload_version` VARCHAR(16)
- `http_status`, `vendor_reference`, `error_code`, `sent_at`, `completed_at`
- index on (`status`, `sent_at`) for the future reconciliation feature

AC

- [ ] `npm run migration:run` then `npm run migration:revert` works on an empty database.
- [ ] The `migrate` service applies migrations before `api` and `worker` start.
