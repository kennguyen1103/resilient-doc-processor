# T15 Mock vendor service

- **Depends on:** [T04](T04-docker-image-and-compose.md)
- **ADRs:** [ADR-0003](../adr/0003-ports-and-adapters-for-external-dependencies.md)
- **Status:** Not started

`mock-vendor/` is its own small Node 24 service (no runtime dependencies) with its own `Dockerfile` (`node:24-alpine`), added to Compose on port 4000.

API

- `POST /vendor/v1/submissions`, header `Idempotency-Key` required.
  - `201 { vendorReference }` new record
  - `409 { vendorReference }` key already accepted
  - `422` same key, different payload
  - `400` payload rejected
  - `503` vendor failing
- `GET /vendor/v1/submissions/{idempotencyKey}`
- `PUT /__admin/scenario`, `GET /__admin/state`, `POST /__admin/reset`, `GET /health`

Scenarios (`MOCK_VENDOR_SCENARIO`, also switchable at runtime): `ok`, `5xx_then_ok`, `5xx_always`, `rate_limit_then_ok`, `accept_then_timeout`, `reject`. `MOCK_VENDOR_FAILURES` (3).

AC

- [ ] `curl` examples for each response are in the README.
