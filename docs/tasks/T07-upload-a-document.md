# T07 Upload a document

- **Depends on:** [T05](T05-database-schema-and-migrations.md), [T06](T06-queues-and-health.md)
- **ADRs:** none
- **Status:** Not started

API: `POST /api/v1/document-jobs`, `multipart/form-data`, field `file`, optional header `Idempotency-Key`.

Controller, service and DTOs in `src/document-jobs/`; file storage as a plain injectable service in `src/storage/` (no port).

- Accept `application/pdf`, `image/png`, `image/jpeg`. Detect the type from the file's first bytes, not the extension or the client's content type.
- Max size from `MAX_UPLOAD_BYTES` (default 10 MB).
- Store the file under a random name on the uploads volume.
- Insert the job as `RECEIVED`, then enqueue on `extraction` with job ID `extract-<jobId>`.
- Response `202 Accepted`: `{ "jobId", "status": "RECEIVED", "statusUrl": "/api/v1/document-jobs/<jobId>" }`.
- Same `Idempotency-Key` again → `202` with the existing job, no new job, no new queue entry.

AC

- [ ] Upload returns in under 1 second with a job ID, before Gemini is called.
- [ ] Two uploads with the same `Idempotency-Key` return the same `jobId`; the database has one job.

Unhappy paths

- No file → `400 FILE_REQUIRED`.
- File too large → `413 FILE_TOO_LARGE`.
- `.exe` renamed to `.pdf` or any other unsupported type → `415 UNSUPPORTED_MEDIA_TYPE`.
- Enqueue fails (Redis down) → job marked `FAILED` with `error_code = QUEUE_UNAVAILABLE`, response `503 SERVICE_UNAVAILABLE`. No job is left in `RECEIVED` without a queue entry.
