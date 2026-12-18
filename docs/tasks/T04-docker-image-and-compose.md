# T04 Docker image and Compose

- **Depends on:** [T02](T02-scaffold-the-project.md)
- **ADRs:** none
- **Status:** Not started

- Multi-stage `Dockerfile`, `node:24-alpine`, non-root user, one image used by both `api` and `worker` (different commands), `HEALTHCHECK` on the API.
- `.dockerignore` excludes `node_modules`, `.env`, `uploads/`, `.git`, `.claude/`.
- `docker-compose.yml` services:
  - `mysql` (8.x, healthcheck, named volume)
  - `redis` (7.x, `--appendonly yes`, named volume)
  - `migrate` (one-shot, runs migrations, `api` and `worker` depend on it completing)
  - `api` (port 3000), `worker`
  - `mock-vendor` is added in T15.
- Uploaded files go to a named volume shared by `api` and `worker`.

AC

- [ ] `cp .env.example .env && docker compose up --build` from a clean clone brings everything up; `GET /health` returns 200.
- [ ] `docker compose down && docker compose up` keeps data (MySQL and Redis volumes).
