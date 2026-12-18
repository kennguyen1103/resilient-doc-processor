# T13 Mock Gemini adapter

- **Depends on:** [T10](T10-core-domain-ports-and-errors.md), [T12](T12-gemini-adapter.md) (error classifier, response parser, `GeminiAdapter` for the real branch)
- **ADRs:** [ADR-0003](../adr/0003-ports-and-adapters-for-external-dependencies.md)
- **Status:** Not started

`src/ai-extraction/adapters/mock-gemini.adapter.ts`: `MockGeminiAdapter` implements `DocumentExtractionPort`.

`src/ai-extraction/ai-extraction.module.ts` (`AIExtractionModule`) is the only place that picks the adapter: a factory provider binds `DOCUMENT_EXTRACTION_PORT` to `GeminiAdapter` when `GEMINI_MODE=real` and to `MockGeminiAdapter` when `GEMINI_MODE=mock` (refused when `NODE_ENV=production`). The extraction processor and service inject the token only, never an adapter class.

Scenarios (`MOCK_GEMINI_SCENARIO`): `success`, `rate_limit_then_success`, `rate_limit_always`, `daily_quota_exhausted`, `unavailable_then_success`, `invalid_response`, `placeholder_values`, `slow`. Knobs: `MOCK_GEMINI_FAILURES` (3), `MOCK_GEMINI_RETRY_DELAY_S` (13), `MOCK_GEMINI_LATENCY_MS` (200). Error bodies are copies of real Gemini responses and go through the same classifier and response parser as the real adapter.

AC

- [ ] Unknown scenario name stops the worker at startup with the list of valid names.
