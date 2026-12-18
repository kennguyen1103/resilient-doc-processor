# T11 Retry policy

- **Depends on:** [T10](T10-core-domain-ports-and-errors.md)
- **ADRs:** [ADR-0001](../adr/0001-gemini-retry-strategy.md)
- **Status:** Done

`src/retry/retry-policy.ts` as in ADR-0001, a pure class (injected `Clock` and `random()`) shared by the extraction and submission processors:

- Server delay present (`Retry-After` header, or `RetryInfo.retryDelay` + `GEMINI_RETRY_DELAY_SAFETY_MS`) → `serverDelay + random(0..RETRY_SERVER_DELAY_JITTER_MS)`.
- Otherwise exponential backoff with equal jitter (`RETRY_BASE_DELAY_MS` 2 s, capped by `RETRY_MAX_DELAY_MS` 5 min).
- Max attempts per error code: rate limited 6, unavailable 5, timeout 3, invalid response 3, quota exhausted / config error / rejected 1.
- Stop when the next attempt would pass the extraction deadline.

AC

- [x] The 18 tests in `test/unit/retry/retry-policy.spec.ts` pass. Parsing of the real 429, 503, 404, 401 and 400 bodies (`Retry-After`, `RetryInfo.retryDelay`, `quotaId`) is provider-specific and is tested with the Gemini adapter in [T12](T12-gemini-adapter.md).
