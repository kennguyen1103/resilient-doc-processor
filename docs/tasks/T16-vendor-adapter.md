# T16 Vendor adapter

- **Depends on:** [T10](T10-core-domain-ports-and-errors.md), [T15](T15-mock-vendor-service.md)
- **ADRs:** [ADR-0002](../adr/0002-vendor-submission-tracking.md), [ADR-0003](../adr/0003-ports-and-adapters-for-external-dependencies.md)
- **Status:** Not started

- `src/vendor-submission/ports/vendor.port.ts`: token `VENDOR_PORT` and `VendorPort.submit(idempotencyKey, payload, { timeoutMs })`, using our own types.
- `src/vendor-submission/ports/vendor-error.ts`: `ClassifiedVendorError`, `VENDOR_UNAVAILABLE`, `VENDOR_RATE_LIMITED`, `VENDOR_REJECTED`.
- `src/vendor-submission/adapters/vendor-http.adapter.ts`: `fetch` to `VENDOR_BASE_URL` with `AbortSignal.timeout(VENDOR_TIMEOUT_MS)`; 2xx and 409 → success (409 flagged duplicate); 429 and 503 → retryable with `Retry-After`; other 5xx, 408, timeout, connection error → `VENDOR_UNAVAILABLE`; other 4xx → `VENDOR_REJECTED`.
- `src/vendor-submission/adapters/vendor-payload.mapper.ts`: `Extraction` → vendor payload, exports `PAYLOAD_VERSION`.
- `src/vendor-submission/vendor-submission.module.ts` (`VendorSubmissionModule`) binds `VENDOR_PORT` to `VendorHttpAdapter`; the only file outside `adapters/` that imports it.

AC

- [ ] Integration tests start the mock vendor in-process on a random port and cover ok, 409, 422, 5xx, 429 with `Retry-After`, timeout, server stopped.
