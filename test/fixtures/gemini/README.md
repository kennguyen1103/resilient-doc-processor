# Gemini response fixtures

Recorded `generateContent` and `models.get` responses for the adapter unit tests (T12) and
`MockGeminiAdapter` (T13). Each file has the capture shape `{ source, status, ms?, headers, text }`:
`text` is the raw (decoded) response body. Load them with `test/support/gemini-fixtures.ts`.

The live captures were made on 2026-12-17 against `gemini-3.8-flash` (free tier) with this prompt
and a response schema with the extraction fields (without `taxAmount`):

> Extract the fields of this invoice. Use null when a field is not present. Dates as YYYY-MM-DD.
> Amounts as plain numbers without currency symbols.

| File                          | Kind      | Notes                                                                      |
| ----------------------------- | --------- | -------------------------------------------------------------------------- |
| `200-success-no-tax.json`     | captured  | Sample invoice US-001; items 145.00, total 154.06 with tax, no `taxAmount` |
| `200-placeholder-values.json` | captured  | Blank invoice template: total 0, every item "Your Description"             |
| `429-rate-limited.json`       | captured  | Per-minute quota, `RetryInfo.retryDelay: "13s"`                            |
| `503-unavailable.json`        | captured  | High demand, no `Retry-After`, no `RetryInfo`                              |
| `404-model-not-found.json`    | captured  | Unknown model name                                                         |
| `401-unauthenticated.json`    | captured  | Invalid API key, `ErrorInfo.reason: ACCESS_TOKEN_TYPE_UNSUPPORTED`         |
| `200-success.json`            | derived   | `200-success-no-tax` plus `taxAmount: 9.06` in the model text              |
| `400-invalid-argument.json`   | synthetic | No 400 was captured                                                        |
| `429-per-day-quota.json`      | synthetic | `quotaId` assumed by analogy with the per-minute one (ADR-0001)            |
| `200-model-get.json`          | synthetic | `GET models/{model}` was not captured                                      |

`src/ai-extraction/adapters/mock-gemini-responses.ts` holds verbatim copies of `200-success`,
`200-placeholder-values`, `429-rate-limited`, `429-per-day-quota` and `503-unavailable` for
`MockGeminiAdapter` (application code cannot read `test/`). `mock-gemini.adapter.spec.ts` fails if
they drift: update both when a fixture changes.

Replace the derived and synthetic files with captures when they are seen on the live API.
The captures contain response headers only; never add request headers (they carry the API key).
