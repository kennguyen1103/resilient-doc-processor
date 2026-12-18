# T10 Extraction types, port and errors

- **Depends on:** [T02](T02-scaffold-the-project.md)
- **ADRs:** [ADR-0003](../adr/0003-ports-and-adapters-for-external-dependencies.md)
- **Status:** Done

Ports and adapters are only for Gemini and the vendor (ADR-0003, `CLAUDE.md`). This task adds the Gemini port and the shared types the processors need; nothing imports from `adapters/`.

- `src/ai-extraction/ai-extraction.schema.ts`: `Extraction` type and Zod schema (`documentType`, `documentNumber`, `documentDate`, `totalAmount`, optional `taxAmount`, `currency`, `items[]`) plus business rules: line items plus tax sum to `totalAmount`, `totalAmount > 0`, no placeholder text such as "Your Description".
- `src/document-jobs/job-status.ts`: `JobStatus` and the allowed transitions (used to build the conditional `WHERE status IN (...)` updates).
- `src/ai-extraction/ports/ai-error.ts`: `ClassifiedAiError`, `AiErrorCode` (`AI_RATE_LIMITED`, `AI_QUOTA_EXHAUSTED`, `AI_UNAVAILABLE`, `AI_TIMEOUT`, `AI_INVALID_RESPONSE`, `AI_CONFIG_ERROR`, `AI_REJECTED`, `AI_DEADLINE_EXCEEDED`).
- `src/ai-extraction/ports/document-extraction.port.ts`: token `DOCUMENT_EXTRACTION_PORT` and `DocumentExtractionPort.extract(input, { timeoutMs, context: { jobId, attemptNo } })` → `{ extraction, meta }`. Input and output use our own types, never Gemini SDK or HTTP types.
- `src/common/clock.ts`: injectable `Clock` (`now()`), with a system implementation; tests replace it with `Test.overrideProvider()`. Not a port.
- No repository or file-storage ports: services use TypeORM repositories and the `src/storage/` service directly.

AC

- [x] Unit tests for the business rules (sum mismatch, zero total, placeholder text) with field-path reasons and no values in the message.
