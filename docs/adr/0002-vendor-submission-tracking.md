# ADR-0002: Tracking vendor submissions for later reconciliation

- **Status:** Accepted
- **Date:** 2026-12-17
- **Deciders:** Nam Nguyen
- **Related:** ADR-0001 (Gemini retry strategy)

## Context

After a successful extraction, the structured result is submitted to an external vendor API over HTTP. The vendor can be unavailable, refuse connections, return 5xx or time out.

Requirements and risks:

1. A successful AI result must not be lost because the vendor is temporarily down.
2. Retries and reprocessing must not create duplicate records at the vendor.
3. **Unknown outcomes:** when a call times out or the worker crashes after sending, we do not know whether the vendor received the submission.
4. Later, operations will need to answer "what exactly did we send, and when?" and reconcile our records with the vendor's.
5. The first release should ship the simplest design that is safe, and leave room to grow as submission volume and reporting needs increase.

Assumption: the vendor honours an `Idempotency-Key` header and returns the original reference (201 or 409) when the same key is sent again. This must be confirmed in the vendor's API contract; the mock vendor used for local development and tests implements it.

## Decision drivers

- No lost results, no duplicate submissions
- A durable record of every submission for audit and future reconciliation
- Simple to build, test and explain now; easy to extend later

## Considered options

1. **No extra tracking** — job status, `vendor_reference` and `job_attempts` only; rely on idempotency.
2. **Track every submission in a `vendor_submissions` table, written before the call; resolve unknown outcomes by resending with the same idempotency key.**
3. Option 2 **+ a vendor lookup** (`GET /submissions?idempotencyKey=`) before resending.
4. Option 2 or 3 **+ scheduled batch reconciliation** against vendor reports.
5. **Transactional outbox** for submission events.

## Decision

Chosen option: **2 — track every submission, simple first.** Options 3–5 are documented follow-ups.

### Table

`vendor_submissions` (one row per send; the idempotency key is the job ID, so it repeats on every send of the same job):

| Column | Purpose |
| --- | --- |
| `job_id`, `idempotency_key` (= job ID) | Link to the job; key sent to the vendor |
| `attempt_no` | Which send of this job the row records; unique per job |
| `status` | `SENDING`, `CONFIRMED`, `REJECTED` |
| `payload` (JSON) | Exactly what was sent |
| `payload_hash` (SHA-256) | Fast comparison during reconciliation |
| `payload_version` | Version of the mapping from our extraction to the vendor format |
| `http_status`, `vendor_reference`, `error_code` | Safe parts of the vendor response |
| `sent_at`, `completed_at` | Timeline |

An index on (`status`, `sent_at`) lets the future reconciliation feature find old rows left in `SENDING`.

### Flow

1. **Write ahead:** before every HTTP call, insert a row with the next `attempt_no`, `status = SENDING`, payload, hash and version.
2. Call the vendor with `Idempotency-Key: {jobId}`.
3. **2xx or 409** → that row `CONFIRMED`, store `http_status`, `vendor_reference` and `completed_at`; job → `COMPLETED`.
4. **4xx other than 409** → that row `REJECTED` with `http_status` and `error_code`; job → `FAILED` at stage `SUBMISSION`.
5. **5xx, connection error, timeout** → that row stays `SENDING`; the submission stage retries with backoff, and the retry writes a new row (same policy shape as ADR-0001, longer delays, no 15-minute deadline).
6. **Unknown outcomes** (timeout, or a crash after sending): a timeout is retryable, so the normal submission retry resends with the same idempotency key and the vendor either creates the record once or returns the existing reference (409) → `CONFIRMED`. After a crash, BullMQ's stalled-job check re-runs the submission the same way.
7. If retries are exhausted, the rows stay `SENDING` and the job is `FAILED` at stage `SUBMISSION`. **These rows are exactly the input of the future reconciliation feature**; no reconciler runs in this release.

### Data handling

- The payload is never written to logs.
- From the vendor response we store only the HTTP status and the vendor reference, not the raw body.
- The payload has the same sensitivity as `extraction_result`, which is already stored; production needs a retention period and column encryption.

## Rejected / deferred options

- **Option 1 – no tracking.** Retries would still be safe, but there is no record of the exact payload or send time, so later reconciliation and incident analysis are impossible. Rejected.
- **Option 3 – vendor lookup before resending.** Cleaner for unknown outcomes and avoids an extra write at the vendor, but depends on the vendor offering a lookup API. **Deferred:** easy to add on top of the same table, with a `last_checked_at` column added in a later migration.
- **Option 4 – scheduled batch reconciliation.** Needed in production when money or regulatory reporting depends on the vendor record. Not justified at the current volume; we add it once operations or finance need a regular report. **Deferred.**
- **Option 5 – transactional outbox.** Removes the gap between saving the extraction result and enqueuing the submission. For now the extraction worker closes that gap on re-run (see ADR-0001). **Deferred.**

## Consequences

**Positive**

- Every submission has a durable record: what was sent, when, and with which mapping version.
- Unknown outcomes are explicit (rows left in `SENDING`) instead of silent.
- No duplicates at the vendor, given its idempotency support.
- A foundation for options 3 and 4 that needs at most an added column.

**Negative / trade-offs**

- **Relies on the vendor honouring idempotency keys.** If a real vendor does not, we must add option 3 or deduplicate by a business key such as `documentNumber`.
- One extra write per send, and the payload is stored again for every send.
- Unknown outcomes are resolved by resending, which costs one extra vendor call in the rare crash or timeout case.

## How this is tested

- Vendor 5xx then success → two rows (attempt 1 `SENDING`, attempt 2 `CONFIRMED`), one vendor record, Gemini called once.
- Vendor down until retries are exhausted → every row `SENDING`, job `FAILED` at `SUBMISSION`, extraction result kept.
- Vendor answers too late (timeout) after accepting → resend with the same key returns 409 → the new row `CONFIRMED`, still one vendor record.
- Vendor 400 → `REJECTED`, job `FAILED` with a safe message.

## Follow-ups

1. Reconciliation feature: a periodic job that picks rows left in `SENDING`, checks them against the vendor and resolves them. (The manual retry endpoint is done: `POST /api/v1/document-jobs/{jobId}/retry`, T18.)
2. Vendor lookup by idempotency key before resending (option 3).
3. Daily reconciliation report: our `CONFIRMED` rows vs the vendor's records, matched by key and payload hash (option 4).
4. Retention policy and encryption for `payload`.
