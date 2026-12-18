# T18 Manual retry

- **Depends on:** [T08](T08-get-job-status.md), [T14](T14-extraction-processor.md), [T17](T17-submission-processor.md)
- **ADRs:** [ADR-0001](../adr/0001-gemini-retry-strategy.md), [ADR-0002](../adr/0002-vendor-submission-tracking.md)
- **Status:** Not started

API: `POST /api/v1/document-jobs/{jobId}/retry`, no body.

Gives the `FAILED` states in ADR-0001 and ADR-0002 a way back, such as `AI_DEADLINE_EXCEEDED`, `AI_CONFIG_ERROR` after the configuration is fixed, `AI_QUOTA_EXHAUSTED` after the daily reset, and vendor retries used up. Controller and service live in `src/document-jobs/`.

- Allowed only from `FAILED`, using a conditional update (`WHERE id = ? AND status = 'FAILED'`). The job restarts from the stage that failed:
  - `failed_stage = EXTRACTION`, or no stage because the upload could not be enqueued (`QUEUE_UNAVAILABLE`): status → `RECEIVED`, new extraction deadline, enqueue on `extraction`.
  - `failed_stage = SUBMISSION`: status → `EXTRACTED`, enqueue on `submission`. The saved `extraction` is reused, so Gemini is not called again. The vendor gets the same `Idempotency-Key` (job ID), so no duplicate record is created (ADR-0002).
- Clears `error_code`, `error_message`, `failed_stage` and `next_retry_at`, and increments a new `manual_retry_count` on `document_jobs`.
- **Retry rounds:** add `retry_round` to `job_attempts` (migration in this task). The unique key becomes (`job_id`, `stage`, `retry_round`, `attempt_no`). `RetryPolicy` counts attempts in the current round only, so a manual retry gets a fresh set of attempts while the earlier history is kept.
- **Queue job IDs** include the round once it is above 0 (`extract-<jobId>-r<n>`, `submit-<jobId>-r<n>`), and the processors follow the same rule. Otherwise BullMQ would ignore the new job because the original ID is already used.
- Not retryable: `AI_REJECTED` and `VENDOR_REJECTED`. The document or payload itself was refused, so a retry would fail the same way.
- Response `202 Accepted`: the same body as `GET /api/v1/document-jobs/{jobId}` (T08), showing the new status.
- `GET` (T08) gains `retryable: boolean`, true only for a `FAILED` job that this endpoint would accept.
- Logs the job ID, the previous error code and the round, never document data.
- Run `npm run api-docs` (T09) and add `JOB_NOT_RETRYABLE` to the safe messages table.

AC (integration tests, real MySQL and Redis, mock Gemini and mock vendor)

- [ ] Gemini `rate_limit_always` → `FAILED` at `EXTRACTION`; switch the scenario to `success`, retry → `COMPLETED`. `job_attempts` shows round 0 and round 1.
- [ ] Vendor `5xx_always` → `FAILED` at `SUBMISSION`; switch the vendor to `ok`, retry → `COMPLETED`. Gemini was called once in total, and the vendor has one record (`/__admin/state`).
- [ ] Two retry requests at the same time → one `202`, one `409`, one new queue entry.

Unhappy paths

- Not a UUID → `400 INVALID_JOB_ID`.
- Unknown job → `404 JOB_NOT_FOUND`.
- Job not `FAILED`, or failed with `AI_REJECTED` / `VENDOR_REJECTED` → `409 JOB_NOT_RETRYABLE`.
- Enqueue fails (Redis down) → the job goes back to `FAILED` with `QUEUE_UNAVAILABLE`, response `503 SERVICE_UNAVAILABLE`.
