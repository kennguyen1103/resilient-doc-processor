# T08 Get job status

- **Depends on:** [T07](T07-upload-a-document.md)
- **ADRs:** none
- **Status:** Not started

API: `GET /api/v1/document-jobs/{jobId}`

Response `200`:

```json
{
  "jobId": "…",
  "status": "EXTRACTING",
  "createdAt": "…",
  "updatedAt": "…",
  "attemptCount": 2,
  "nextRetryAt": "…",
  "failedStage": null,
  "error": null,
  "extraction": null,
  "vendorReference": null
}
```

- `extraction` is present from `EXTRACTED` onwards; `vendorReference` when `COMPLETED`.
- `error` is `{ code, message }` with a safe message from a fixed table, never the upstream text.

AC

- [ ] Status reflects each stage while a job moves through the pipeline.

Unhappy paths

- Not a UUID → `400 INVALID_JOB_ID`.
- Unknown job → `404 JOB_NOT_FOUND`.
