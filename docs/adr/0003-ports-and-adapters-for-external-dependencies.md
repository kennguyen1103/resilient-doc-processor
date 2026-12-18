# ADR-0003: Ports and adapters for Gemini and the vendor API

- **Status:** Accepted
- **Date:** 2026-12-17
- **Deciders:** Nam Nguyen
- **Related:** ADR-0001 (Gemini retry strategy), ADR-0002 (vendor submission tracking)

## Context

The service depends on two external systems:

- **Google Gemini**, called through the `@google/genai` SDK, for document extraction.
- **The vendor API**, called over HTTP, to submit extraction results.

We need to:

1. Reproduce their failure modes on demand — Gemini 429 (with and without a retry delay), unusable responses, very slow responses; vendor 5xx, connection failures — without waiting for them to happen and without waiting 15 minutes for a timeout.
2. Run automated tests that are deterministic and never call the real Gemini (cost, quota, flakiness, sensitive data).
3. Let developers, QA and operators run the whole system locally with `docker compose up`, with no Gemini API key, and switch failure behaviour by configuration.
4. Keep the workflow code (state transitions, retry policy, deadlines) independent of SDK and HTTP details, because the Gemini SDK changes quickly and the vendor contract may change.

## Decision drivers

- Failure scenarios reproducible both in tests and in a running system
- Deterministic, fast tests
- The real error-handling code must run unchanged against simulated failures
- Low coupling to the Gemini SDK and vendor wire format
- Little extra infrastructure; simple to explain

## Considered options

1. **Ports and adapters (hexagonal architecture)** — the workflow depends on interfaces (`DocumentExtractionPort`, `VendorPort`); real and simulated adapters are selected by configuration through dependency injection.
2. **Test-only module mocking** — `jest.mock()` or `Test.overrideProvider()` replacing the concrete service in tests.
3. **In-process HTTP interception** — `nock` or Mock Service Worker intercepting the requests the SDK and `fetch` make.
4. **Out-of-process mock HTTP server** — a fake service the app calls over the network: hand-written, or tools such as WireMock, Mockoon or Prism (from an OpenAPI contract).
5. **Record and replay** — record real Gemini/vendor traffic once (Polly.js, nock back) and replay it.
6. **Network fault injection proxy** — Toxiproxy between the app and a dependency to add latency, cut connections or drop data.
7. **Simulation flags inside the real adapters** — `if (SIMULATE) throw ...` in production code.

## Decision

Chosen option: **1 — ports and adapters**, with one adapter choice per dependency:

| Dependency | Port | Production adapter | Simulation |
| --- | --- | --- | --- |
| Gemini | `DocumentExtractionPort` | `GeminiAdapter` (REST `generateContent`) | `MockGeminiAdapter`, **in-process** |
| Vendor | `VendorPort` | `VendorHttpAdapter` (`fetch`) | the same `VendorHttpAdapter` pointed at **`mock-vendor`, a small HTTP service in this repository** (option 4, hand-written) |

File storage and the clock are **not** behind ports: they are ordinary injectable NestJS services (`StorageService`, `Clock` in `src/common/clock.ts`) that tests replace with `Test.overrideProvider()` (T10).

### Rules

- The workflow (processors, retry policy, state transitions) imports only ports, never the SDK or an HTTP client.
- Adapters are selected in the module factory: `GEMINI_MODE=real|mock`, `VENDOR_BASE_URL`. The application refuses to start with `GEMINI_MODE=mock` when `NODE_ENV=production`.
- **Simulated failures look like real ones.** `MockGeminiAdapter` throws errors with the real HTTP status and error body (including `QuotaFailure` and `RetryInfo`) and returns the real response envelope, so the real error classifier, timeout wrapper, finish-reason check and validation run unchanged. It never returns pre-classified errors for HTTP failures.
- **No in-memory counters in simulations.** "Fail N times then succeed" uses the attempt number stored in MySQL, so it behaves the same with several workers and after restarts.
- **Why the vendor gets a real server and Gemini does not:** the vendor is plain HTTP, so connection refused, timeouts and 5xx must travel through the real HTTP adapter; a small server makes that cheap. Emulating Gemini's REST API faithfully would be costly and drift with every SDK release, and the SDK is not part of what we need to test.
- Ports stay at external boundaries only. Internal services do not get interfaces "just in case".

### Scenarios provided

- Gemini (`MOCK_GEMINI_SCENARIO`): `success`, `rate_limit_then_success`, `rate_limit_always`, `daily_quota_exhausted`, `unavailable_then_success`, `invalid_response`, `placeholder_values`, `slow`. Error bodies are copies of responses captured from the live API on 2026-12-17.
- Vendor (`MOCK_VENDOR_SCENARIO` or `PUT /__admin/scenario`): `ok`, `5xx_then_ok`, `5xx_always`, `rate_limit_then_ok`, `accept_then_timeout`, `reject` (T15); "down" by stopping the `mock-vendor` container.

## Rejected options

- **2 – Test-only module mocking.** Fine inside unit tests, but nothing can be reproduced in a running system, and it couples tests to concrete classes. We still use `Test.overrideProvider()` where convenient, on ports.
- **3 – HTTP interception (nock / MSW).** No code change needed, but test-only, and the fakes must copy the SDK's exact wire format, which breaks when the SDK changes. Kept as an option for a future contract test of `GeminiAdapter`.
- **4 for Gemini – fake Gemini HTTP server.** Most realistic, but requires re-implementing Gemini's REST endpoints and relies on overriding the SDK base URL; high effort and drift for little benefit. **Tools such as WireMock, Mockoon or Prism for the vendor** were not chosen because there is no published vendor OpenAPI contract yet and they add another runtime (WireMock needs Java); our mock is ~150 lines of TypeScript with no dependencies. Prism becomes attractive once the vendor publishes an OpenAPI document.
- **5 – Record and replay.** Gives realistic success responses but cannot produce failures without hand-editing, and recordings would contain document content, which may be sensitive.
- **6 – Toxiproxy.** Excellent for latency and connection faults, but adds a container and cannot produce application-level errors such as a 429 body or an empty AI response. **Deferred** for resilience testing at larger scale.
- **7 – Flags in the real adapters.** Puts test behaviour on the production code path and makes it easy to ship a simulation switch by mistake.

## Consequences

**Positive**

- Every failure scenario is reproducible by configuration, locally and in CI, without a Gemini API key.
- Tests are deterministic and fast; the real classifier, retry policy, timeouts and validation are exercised.
- An SDK change or a move to Vertex AI touches only `GeminiAdapter`.
- Clear separation of responsibilities between workflow, integrations and persistence.

**Negative / trade-offs**

- A few extra files and one level of indirection.
- The mock can drift from the real behaviour. Mitigations: one documented manual call to the real Gemini when the adapter changes (see ADR-0001), and the vendor contract confirmed with the vendor before go-live.
- `GeminiAdapter` itself is only verified by that manual call, not by automated tests; a contract test (option 3) is a follow-up.
- `mock-vendor` must be kept in step with the vendor's real contract.

## How this is used in tests

- Unit tests: retry policy, classifier and processors with `MockGeminiAdapter` and an injected clock (fake timers for the slow scenario).
- Integration tests: `createMockVendorServer()` started in-process on a random port; assertions on job state, attempt history and the mock's `/__admin/state`.
- End-to-end: `docker compose up` with `GEMINI_MODE=mock`, upload → `COMPLETED`.

## When to revisit

- The vendor publishes an OpenAPI contract → consider Prism or a contract test (Pact).
- Resilience testing under load → add Toxiproxy.
- More AI providers → add one adapter per provider behind `DocumentExtractionPort` and one case in `AIExtractionModule`; the core does not change.
