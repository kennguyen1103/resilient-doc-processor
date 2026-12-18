# ADR-0001: Retry strategy for Gemini extraction calls

- **Status:** Accepted
- **Date:** 2026-12-17
- **Deciders:** Nam Nguyen
- **Related:** ADR-0002 (vendor submission tracking)

## Context

The extraction stage sends each uploaded document to Gemini and expects a structured JSON result. Gemini is an external dependency that can:

- reject requests with **HTTP 429 / `RESOURCE_EXHAUSTED`** when a quota or rate limit is hit;
- return **5xx** or fail at the network level;
- be **very slow**, or not return a usable response for a long time;
- return **HTTP 200 with an empty or invalid payload** (no text, invalid JSON, missing required fields).

Requirements that shape the decision:

1. A 429 must not immediately lose the job; retries must use backoff, have limits, honour any server-provided delay and avoid retry storms.
2. A client request must never be held open while Gemini is slow; the 15-minute "no usable response" case must end in a clear, recoverable state.
3. Work must survive an application restart.
4. Every attempt must be visible for audit and debugging.
5. Failure scenarios must be reproducible in tests without waiting in real time.

Observed behaviour, verified against the live API on 2026-12-17 with `gemini-3.8-flash` on the free tier:

| Call | Result | Notes |
| --- | --- | --- |
| Under high demand | **503 `UNAVAILABLE`** after ~7.6 s | "This model is currently experiencing high demand"; no `Retry-After` header, no `RetryInfo` |
| Under high demand | **No answer within 90 s** | Our client timeout fired; no HTTP status |
| Under high demand | **200 after ~126 s** | `server-timing` confirmed ~125.6 s spent by the API; thinking model (`thoughtsTokenCount`, `thoughtSignature` part) |
| Blank invoice template | **200, schema-valid but unusable** | `totalAmount: 0`, every item "Your Description" with amount 0 |
| Bursting requests | **429 `RESOURCE_EXHAUSTED`** after ~0.8 s | No `Retry-After` header; `RetryInfo.retryDelay: "13s"` while the message said "retry in 13.93 s"; `QuotaFailure.quotaId: GenerateRequestsPerMinutePerProjectPerModel-FreeTier`, `quotaValue: 5` |
| Unknown model name | **404 `NOT_FOUND`** after ~0.4 s | "models/… is not found for API version v1beta, or is not supported for generateContent"; a configuration error that would fail every job |
| Invalid API key | **401 `UNAUTHENTICATED`** after ~0.3 s | "API key not valid"; `www-authenticate` header; same configuration-error class |

The Google Gen AI SDK has its own automatic retry for 429 and 5xx.

## Decision drivers

- Resilience without losing jobs
- Visibility of every attempt (audit, status API)
- Survives worker restarts
- Deterministic, fast tests
- Simplicity: easy for the team to build, operate and reason about

## Considered options

1. **Rely on the SDK's built-in retry.**
2. **BullMQ native `attempts` + `backoff`** (exponential or custom strategy).
3. **Custom retry policy + BullMQ delayed re-scheduling, attempts recorded in MySQL.**
4. **Retry loop with `sleep` inside the worker.**

## Decision

Chosen option: **3 — a custom, pure `RetryPolicy` with BullMQ delayed re-scheduling, attempts recorded in MySQL.**

### Error classification

| Gemini outcome | Code | Retryable | Max attempts |
| --- | --- | --- | --- |
| HTTP 429, per-minute quota | `AI_RATE_LIMITED` | Yes | 6 |
| HTTP 429, `quotaId` contains `PerDay` | `AI_QUOTA_EXHAUSTED` | No (fails fast; retry after the daily reset) | 1 |
| HTTP 5xx (e.g. 503 high demand), 408, network error | `AI_UNAVAILABLE` | Yes | 5 |
| Per-call timeout fired | `AI_TIMEOUT` | Yes | 3 |
| HTTP 200 but empty / invalid JSON / schema mismatch / business-rule failure / `finishReason: MAX_TOKENS` | `AI_INVALID_RESPONSE` | Yes (bounded) | 3 |
| HTTP 401, 403 (API key), 404 (model) | `AI_CONFIG_ERROR` | No; retry the jobs after fixing the configuration | 1 |
| HTTP 400; `finishReason` SAFETY, RECITATION and similar | `AI_REJECTED` | No | 1 |
| Stage deadline reached | `AI_DEADLINE_EXCEEDED` | No (manual retry only) | — |

### Retry delay

```
serverDelay = Retry-After header  ->  RetryInfo.retryDelay in body + 1 s safety margin  ->  none

if serverDelay is known:  delay = serverDelay + random(0 .. 3 s)                         # follow the server, plus jitter
else:                     delay = min(base * 2^(attempt-1), maxDelay) * random(0.5 .. 1)  # exponential backoff, equal jitter

delay = min(delay, maxDelay)          # then the stage deadline check below
```

- **When Gemini says when to retry, we follow it.** It knows its own quota window (per minute, resetting on a fixed cycle); stretching that delay exponentially would not make the quota return sooner, it would only make jobs wait longer.
- `retryDelay` is truncated to whole seconds, so a 1 s margin is added (`GEMINI_RETRY_DELAY_SAFETY_MS`). The `Retry-After` header is still honoured: Gemini did not send it, but a gateway or proxy may.
- **Jitter is added on top of the server delay** (`RETRY_SERVER_DELAY_JITTER_MS`, default 3 s), never subtracted, so jobs rate-limited at the same moment do not all retry at the same moment.
- **When there is no server delay** (503 "high demand", timeouts, network errors, unusable responses) we do not know when the service recovers, so we back off exponentially with equal jitter.
- Sustained pressure is handled by the shared queue limiter, the per-code attempt limit and the stage deadline, not by stretching a delay the server already gave us.
- Defaults: base = 2 s, maxDelay = 5 min.

Example with Gemini answering `retryDelay: "13s"` every time: waits of about 14–17 s, five times, then `FAILED` with `AI_RATE_LIMITED` after the 6th attempt — roughly 1.5 minutes in total, well inside the 15-minute deadline.

### Configuration errors

401/403 (invalid or unauthorised API key) and 404 (unknown model) are `AI_CONFIG_ERROR`, kept separate from `AI_REJECTED` (a problem with one document): they are never retried automatically, but the affected jobs are not the document's fault and can be retried once the configuration is fixed. Clients only see a generic safe message, because the upstream message names internal settings such as the model. Since such errors fail **every** job, the worker calls `GET /v1beta/models/{model}` once at startup, which validates both the key and the model, and refuses to start if it fails; the health endpoint reports it. The API key is never logged.

### Timeouts and deadline

- **Per call:** each Gemini call is cancelled with an `AbortController` after `GEMINI_CALL_TIMEOUT_MS` (default 180 s, because a real call took ~126 s under high demand), never longer than the time left before the deadline.
- **Per stage:** the extraction stage has a deadline of `EXTRACTION_DEADLINE_MS` (default 15 min) counted from `extraction_started_at`. If the next retry would start after the deadline, the job fails with `AI_DEADLINE_EXCEEDED` instead of scheduling a retry that cannot finish in time.
- The HTTP API only accepts the upload and returns `202 Accepted` with a job ID; it never waits for Gemini.
- A cancelled call may still be processed (and billed) by Gemini; retries are bounded for that reason. Extraction has no side effects at Gemini, so retrying is otherwise safe.

### Validating a 200 response

1. `finishReason` must be `STOP` (see the classification table).
2. Only `text` parts are joined; thinking models add other parts such as `thoughtSignature`.
3. The text must be JSON matching the extraction schema (Zod).
4. Business rules: line items plus `taxAmount` (when present) add up to `totalAmount`, `totalAmount > 0`, no placeholder descriptions. These catch schema-valid but unusable answers such as a blank template. Retrying them rarely helps, which is why the limit is low; in production they would go to human review.
5. `modelVersion`, `responseId` and token counts are stored with the attempt, so every result can be traced to the model that produced it.

### Scheduling and persistence

- On a retryable error the worker records the attempt in `job_attempts`, stores `next_retry_at` and the error code on the job, then calls `job.moveToDelayed(retryAt)` and throws `DelayedError`.
- **Attempts are counted in MySQL, not with BullMQ `attempts`.** The history is auditable and survives a Redis restart.
- A worker only processes a job whose state is `RECEIVED` or `EXTRACTING` (conditional update), so duplicate deliveries are ignored.
- **Crash recovery without a reconciler:** if a worker dies while holding a job, BullMQ's stalled-job check returns the job to the queue; delayed retries survive restarts because Redis runs with AOF. If a run saved the result but died before enqueueing the submission, the re-run sees `EXTRACTED` and only enqueues the submission (idempotent job ID).
- If enqueueing fails right after the upload is stored, the API returns an error and marks the job `FAILED`, so nothing is left silently waiting. A transactional outbox would remove this gap in production.

### Preventing retry storms

- Exponential backoff with jitter.
- Worker concurrency cap for the `extraction` queue and a **queue-wide limiter shared by all workers**, sized to the Gemini quota (free tier: 5 requests per minute per project per model, from `QuotaFailure`). Without it, 10 jobs arriving together would guarantee 429s.
- **The SDK's automatic retry is disabled or set to a single attempt**, so retries are not stacked on top of each other.

### Configuration

All limits (`RETRY_BASE_DELAY_MS`, `RETRY_MAX_DELAY_MS`, `RETRY_SERVER_DELAY_JITTER_MS`, `GEMINI_RETRY_DELAY_SAFETY_MS`, `VENDOR_MAX_ATTEMPTS`, `VENDOR_RETRY_MAX_DELAY_MS`, `GEMINI_CALL_TIMEOUT_MS`, `EXTRACTION_DEADLINE_MS`, `EXTRACTION_CONCURRENCY`, `GEMINI_RATE_LIMIT_MAX`, `GEMINI_RATE_LIMIT_WINDOW_MS`) come from environment variables, so tests can shrink the 15-minute deadline to seconds. The per-code max attempts for extraction are constants (`AI_MAX_ATTEMPTS` in `src/retry/retry-policy.ts`), because they follow from the error classification above rather than from the environment.

## Rejected options

- **Option 1 – SDK retry.** Invisible to our code: attempts are not recorded, the worker is blocked while it waits, the deadline cannot be enforced and a restart loses the retry state.
- **Option 2 – BullMQ `attempts` + `backoff`.** Less code and a reasonable alternative. Rejected because attempt counts live only in Redis, per-error limits and the server-provided delay need a custom strategy anyway, and the attempt history is not available to the status API or for audit.
- **Option 4 – `sleep` loop in the worker.** Blocks a worker slot for minutes and loses all retry state on restart.
- **Delay rule `max(serverDelay, exponential backoff)`.** Backs off further as failures accumulate even when the server gave a delay. Rejected: it delays recovery beyond the quota window, and once the server delay dominates, the jitter of the backoff no longer applies, so jobs rate-limited together retry together. Worth reconsidering if many clients compete for one quota and fixed-pace retries keep failing.

## Consequences

**Positive**

- A 429 or a slow Gemini never loses a job; every outcome ends in `EXTRACTED` or a clear `FAILED` state with a safe reason.
- Every attempt is visible in `job_attempts` and through `next_retry_at` in the status API.
- `RetryPolicy` is a pure class with injected `random()` and clock, so tests are deterministic and fast.
- Behaviour is tunable per environment without code changes.

**Negative / trade-offs**

- More code than BullMQ's built-in retry; state lives in two places (MySQL and the queue). Crash cases are covered by BullMQ's stalled-job handling and the `EXTRACTED` re-entry; a periodic reconciler is a documented follow-up.
- Retrying `AI_INVALID_RESPONSE` costs extra tokens; it is limited to 2 retries.
- The queue-wide limiter is sized for one project's quota; with several customers sharing it, one heavy customer can slow down the others (per-customer limits are a follow-up).
- The per-day quota `quotaId` name is assumed by analogy with the observed per-minute one; confirm it when a per-day 429 is seen.

## How this is tested

- Unit: `RetryPolicy.decide()` — server delay followed with added jitter (even when backoff would be longer), jobs spread apart, cap on long delays, exponential backoff with jitter when no server delay, max attempts, deadline exceeded, non-retryable errors.
- Unit (Gemini adapter, T12): parsing of `Retry-After` (seconds and HTTP date), `RetryInfo.retryDelay` (+ margin) and `quotaId`, using the real 429 and 503 bodies captured above. Provider-specific parsing stays in the adapter; `RetryPolicy` only sees `serverDelayMs`.
- Failure scenarios with the mock Gemini adapter (bodies copied from the live API): `rate_limit_then_success`, `rate_limit_always`, `daily_quota_exhausted`, `unavailable_then_success`, `invalid_response`, `placeholder_values`, `slow` (with timeouts shortened via env).

## When to revisit

- Many tenants share one Gemini quota (per-tenant rate limits or provisioned throughput).
- Moving to Vertex AI, a paid tier or the Gemini Batch API for non-urgent documents.
- Repeated 503s from one model: automatic fallback to a second model (results tagged with `modelVersion`).
- Monitoring shows a high rate of `AI_INVALID_RESPONSE` (prompt or schema problem rather than a transient one).
