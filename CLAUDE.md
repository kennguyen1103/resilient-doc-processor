# CLAUDE.md

Guidance for Claude Code in this repository.

## What this service does

Accepts PDF or image uploads, returns a job ID immediately, extracts structured data with Gemini in a background worker, validates it, stores it in MySQL, and submits it to a vendor API. Every failure is classified, retried where it makes sense, and visible through the job status endpoint.

Stack: Node.js 24 LTS, NestJS 11, TypeScript (strict), MySQL 8 (TypeORM migrations), Redis 7 + BullMQ, Zod, pino, Docker Compose.

## Where things are

- `docs/tasks/index.md` – list of tasks, each linking to its own file (`docs/tasks/T01-…md`). Every change starts from one task.
- `docs/adr/` – architecture decisions. Read the ADRs a task links to before planning it.
  - ADR-0001 Gemini retry strategy
  - ADR-0002 Vendor submission tracking
  - ADR-0003 Ports and adapters for external dependencies
- `docs/architecture/` – diagrams.

## Layout and dependency rule

Standard NestJS feature modules (`Controller -> Service -> TypeORM repository`). Ports and adapters are used only for the two external integrations that need swapping and failure simulation: **Gemini** and the **vendor API** (ADR-0003). Everything else is plain NestJS with no extra interfaces.

```text
src/
  main.api.ts, main.worker.ts
  app/              api.module.ts, worker.module.ts (module wiring)
  config/           env parsing and validation (Zod)
  common/           logger, correlation ID, exception filter, safe error messages, Clock
  database/         TypeORM data source, migrations
  queue/            BullMQ setup (queues `extraction`, `submission`)
  storage/          file storage service (local disk)
  retry/            retry-policy.ts (pure, shared by both processors)
  document-jobs/    controller, service, DTOs, entities (document_jobs, job_attempts), job status updates
  ai-extraction/    AIExtractionModule: ai-extraction.processor.ts, ai-extraction.service.ts, ai-extraction.schema.ts (Zod + business rules)
    ports/          document-extraction.port.ts (interface + DI token), ai-error.ts (ClassifiedAiError)
    adapters/       gemini.adapter.ts, mock-gemini.adapter.ts, Gemini error parsing
  vendor-submission/ VendorSubmissionModule: vendor-submission.processor.ts, vendor-submission.service.ts, vendor_submissions entity
    ports/          vendor.port.ts (interface + DI token), vendor-error.ts (ClassifiedVendorError)
    adapters/       vendor-http.adapter.ts, vendor-payload.mapper.ts
mock-vendor/        standalone mock vendor service
test/               unit/, integration/, e2e/
```

- **The hexagonal rule applies only inside `ai-extraction/` and `vendor-submission/`.** Processors and services depend on the port token, never on a concrete adapter. Only the `adapters/` folders may import `@google/genai` or call `fetch`, and nothing imports from an `adapters/` folder except the module that wires it. ESLint enforces this; do not disable the rule.
- The module picks the adapter from config (`GEMINI_MODE=real|mock`, `VENDOR_BASE_URL`).
- Provider-specific parsing (Gemini error bodies, vendor status codes) stays inside the adapter. Processors and services see only `ClassifiedAiError` and `ClassifiedVendorError`.
- Port input and output types are our own types, never SDK or HTTP types.
- Do not add ports for anything else: repositories, storage and the clock are ordinary injectable services. Tests replace them with `Test.overrideProvider()`.

## How to work a task

1. Read the task file in `docs/tasks/`, the tasks it depends on, and the ADRs it links to.
2. Propose a plan: files to add or change, tests to write, how each acceptance criterion and unhappy path will be checked. Wait for approval.
3. Implement only that task. If something outside the task needs to change, say so instead of doing it.
4. Write or update tests in the same change. Run `npm run lint`, `npm test` and, when the task touches MySQL, Redis or the vendor, `npm run test:integration`.
5. In the task file, tick the AC boxes and set `Status` to `Done`. If the API changed, run `npm run api-docs`.
6. Do not commit or push; the user commits directly to `main`. Summarise what changed and suggest a Conventional Commit message.

## Rules

- Never log or return secrets: `GEMINI_API_KEY`, `x-goog-api-key`, `authorization`.
- Never return upstream error text to the client. Map error codes to the safe messages table.
- Never log document contents or extracted values; log job ID, error code, status and timings.
- All tunables come from env via `src/config/`. Add every new variable to `.env.example` and the README.
- No BullMQ auto-retry. Retries are scheduled by the processors with `moveToDelayed` + `DelayedError`, using `src/retry/retry-policy.ts`.
- MySQL is the source of truth for job status. Status changes use conditional updates (`WHERE status IN (...)`).
- Time comes from the injectable `Clock` in `src/common/`, never `Date.now()` or `new Date()`, so tests can control it.
- Tests must not call the real Gemini API or the network. Use the mock adapters and the in-process mock vendor.
- Code, comments, commit messages and docs are in English.

## Commands

```bash
npm run lint
npm test                    # unit
npm run test:integration    # needs docker compose up mysql redis
npm run test:e2e            # docker compose --profile test
npm run migration:run
npm run api-docs            # regenerate docs/openapi.json (Swagger)
docker compose up --build
```

## Commit conventions

- No pull requests and no feature branches: work is committed directly to `main`, at least one commit per task.
- Conventional Commits, referencing the task: `feat(api): accept document uploads (T07)`.
