# T14 Extraction processor

- **Depends on:** [T07](T07-upload-a-document.md), [T11](T11-retry-policy.md), [T12](T12-gemini-adapter.md), [T13](T13-mock-gemini-adapter.md)
- **ADRs:** [ADR-0001](../adr/0001-gemini-retry-strategy.md)
- **Status:** Not started

`src/ai-extraction/ai-extraction.processor.ts`, `@Processor('extraction')`, kept thin: it reads the job data and delegates to `src/ai-extraction/ai-extraction.service.ts`, which calls `DOCUMENT_EXTRACTION_PORT`, `RetryPolicy` and the TypeORM repositories:

- Concurrency `EXTRACTION_CONCURRENCY` (2); queue-wide limiter `GEMINI_RATE_LIMIT_MAX` per `GEMINI_RATE_LIMIT_WINDOW_MS` (5 per 60 s).
- Only runs from `RECEIVED` or `EXTRACTING` (conditional update). From `EXTRACTED`, re-enqueues `submit-<jobId>` and returns (crash between save and enqueue).
- Sets `extraction_deadline_at` on first run (`EXTRACTION_DEADLINE_MS`, default 15 min). Each call's timeout is `min(GEMINI_CALL_TIMEOUT_MS, time left before the deadline)`, so a slow call never runs past the deadline.
- Every call writes a `job_attempts` row.
- Retryable error → update `attempt_count`, `next_retry_at`, `job.moveToDelayed(...)`, `throw new DelayedError()`.
- Not retryable, attempts used up, or deadline reached → `FAILED`, `failed_stage = EXTRACTION`, safe message.
- Success → save `extraction`, status `EXTRACTED`, enqueue `submission` with job ID `submit-<jobId>`.

AC (integration tests, real MySQL and Redis, mock Gemini, delays shortened via env)

- [ ] `success` → `EXTRACTED`, one attempt row.
- [ ] `rate_limit_then_success` → 3 attempts with delays ≥ the server delay, then `EXTRACTED`.
- [ ] `invalid_response` and `placeholder_values` → `FAILED` with `AI_INVALID_RESPONSE` after 3 attempts.
- [ ] `slow` with `EXTRACTION_DEADLINE_MS` shortened → `FAILED` with `AI_DEADLINE_EXCEEDED` (or `AI_TIMEOUT` attempts then deadline).
- [ ] `daily_quota_exhausted` → `FAILED` after one attempt.
