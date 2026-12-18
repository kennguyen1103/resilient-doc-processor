# T09 API documentation (Swagger)

- **Depends on:** [T08](T08-get-job-status.md)
- **ADRs:** none
- **Status:** Done

- Swagger UI at `/docs`, generated with `@nestjs/swagger` from the controllers and DTOs.
- `npm run api-docs` writes the spec to `docs/openapi.json` (committed), including every error response and an example for each.

AC

- [x] `docs/openapi.json` matches the running API (regenerate in each commit that changes the API).
