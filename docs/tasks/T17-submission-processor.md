# T17 Submission processor

- **Depends on:** [T14](T14-extraction-processor.md), [T16](T16-vendor-adapter.md)
- **ADRs:** [ADR-0001](../adr/0001-gemini-retry-strategy.md), [ADR-0002](../adr/0002-vendor-submission-tracking.md)
- **Status:** Not started

`src/vendor-submission/vendor-submission.processor.ts`, `@Processor('submission')`, kept thin: it reads the job data and delegates to `src/vendor-submission/vendor-submission.service.ts`, which calls `VENDOR_PORT`, `RetryPolicy` and the TypeORM repositories:

- Only runs from `EXTRACTED` or `SUBMITTING`; sets `SUBMITTING`.
- Before each call: insert a `vendor_submissions` row `SENDING` with payload, hash and version.
- Call the vendor with `Idempotency-Key = jobId`.
- Success or 409 → row `CONFIRMED`, job `COMPLETED` with `vendor_reference`.
- Retryable → same retry rules as ADR-0001 (server delay + jitter, else exponential + jitter), max `VENDOR_MAX_ATTEMPTS` (8), max delay 10 min, no 15-minute deadline. The row stays `SENDING` (ADR-0002).
- Not retryable or attempts used up → row `REJECTED` (if the vendor answered), job `FAILED`, `failed_stage = SUBMISSION`. The extraction stays saved; Gemini is never called again.

AC (integration tests)

- [ ] `5xx_then_ok` → job `COMPLETED`, one record in the vendor (`/__admin/state`), several `vendor_submissions` rows.
- [ ] `accept_then_timeout` → job `COMPLETED`, still one record in the vendor.
- [ ] `5xx_always` → job `FAILED` at `SUBMISSION`, `extraction` still present, Gemini called once.
- [ ] Vendor stopped then started again within the retry window → job `COMPLETED`.
