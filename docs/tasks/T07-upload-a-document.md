# T07 Upload a document

- **Depends on:** [T05](T05-database-schema-and-migrations.md), [T06](T06-queues-and-health.md)
- **ADRs:** none
- **Status:** Done

API: `POST /api/v1/document-jobs`, `multipart/form-data`, field `file`, optional header `Idempotency-Key`.

Controller, service and DTOs in `src/document-jobs/`; file storage as a plain injectable service in `src/storage/` (no port).

- Accept `.pdf`, `.png`, `.jpg`/`.jpeg` (→ `application/pdf`, `image/png`, `image/jpeg`). The type is decided by the file name's extension, case-insensitive; the client's content type is ignored. _Agreed simplification (2026-12-18): no magic-byte check for now, so a renamed binary is accepted. Detecting the type from the file's first bytes is deferred._
- Max size from `MAX_UPLOAD_BYTES` (default 10 MB).
- Store the file under a random name on the uploads volume.
- Insert the job as `RECEIVED`, then enqueue on `extraction` with job ID `extract-<jobId>`.
- Response `202 Accepted`: `{ "jobId", "status": "RECEIVED", "statusUrl": "/api/v1/document-jobs/<jobId>" }`.
- Idempotency, on two keys (agreed 2026-12-18): the `Idempotency-Key` header and the SHA-256 checksum of the file content (`document_jobs.checksum`, unique). If either matches an existing job → `202` with that job and its current status (even `FAILED`, recovered via T18), no new job, no new queue entry. The key is checked first.
- Enqueue is bounded by `ENQUEUE_TIMEOUT_MS` (default 2 s), so an unreachable Redis fails fast instead of hanging.

AC

- [x] Upload returns in under 1 second with a job ID, before Gemini is called.
- [x] Two uploads with the same `Idempotency-Key` return the same `jobId`; the database has one job.
- [x] Two uploads of the same file content (any name, no key) return the same `jobId`; the database has one job.

Unhappy paths

- No file → `400 FILE_REQUIRED`.
- File too large → `413 FILE_TOO_LARGE`.
- Unsupported extension (e.g. `.exe`, `.txt`, `.pdf.exe`) → `415 UNSUPPORTED_MEDIA_TYPE`. (`.exe` renamed to `.pdf` is accepted until content detection is added.)
- Invalid `Idempotency-Key` (not 1–128 of `[A-Za-z0-9._:-]`) → `400 INVALID_IDEMPOTENCY_KEY`.
- Enqueue fails (Redis down) → job marked `FAILED` with `error_code = QUEUE_UNAVAILABLE` (no `failed_stage`), response `503 SERVICE_UNAVAILABLE`. No job is left in `RECEIVED` without a queue entry.
