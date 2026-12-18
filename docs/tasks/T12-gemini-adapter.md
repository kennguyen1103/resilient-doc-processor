# T12 Gemini adapter

- **Depends on:** [T10](T10-core-domain-ports-and-errors.md), [T11](T11-retry-policy.md)
- **ADRs:** [ADR-0001](../adr/0001-gemini-retry-strategy.md), [ADR-0003](../adr/0003-ports-and-adapters-for-external-dependencies.md)
- **Status:** Not started

`src/ai-extraction/adapters/` (the only folder allowed to call Gemini; see T02 lint rules):

- `gemini.adapter.ts`: `GeminiAdapter` implements `DocumentExtractionPort`: REST `models/{GEMINI_MODEL}:generateContent`, header `x-goog-api-key`, file as `inline_data` (base64), `responseMimeType: application/json` + `responseSchema`, `temperature: 0`. No client-side auto-retry. Per-call timeout `GEMINI_CALL_TIMEOUT_MS` (default 180 s) via `AbortController`.
- `gemini-error-classifier.ts`: HTTP status and body → `ClassifiedAiError` (daily quota → `AI_QUOTA_EXHAUSTED`; 401/403/404 → `AI_CONFIG_ERROR`).
- `gemini-response.ts`: check `finishReason` (`STOP` ok; `MAX_TOKENS` → invalid, retryable; `SAFETY`, `RECITATION` and similar → rejected), join `text` parts only (skip `thoughtSignature`), parse with the extraction schema (`src/ai-extraction/ai-extraction.schema.ts`), return `modelVersion`, `responseId` and token counts.
- On worker start in real mode, `GET models/{GEMINI_MODEL}` once; on 401/403/404 log `AI_CONFIG_ERROR` and exit.

AC

- [ ] Unit tests feed recorded responses (success, placeholder values, 429, 503, 404, 401, 400) and get the expected result or error code.
