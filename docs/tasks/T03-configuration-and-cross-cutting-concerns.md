# T03 Configuration and cross-cutting concerns

- **Depends on:** [T02](T02-scaffold-the-project.md)
- **ADRs:** none
- **Status:** Not started

- `src/config/`: environment parsed and validated with Zod at startup. Missing or invalid variables stop the process with a list of the problems (names only, never values).
- `.env.example` lists every variable with a safe default or a placeholder.
- `src/common/`: pino logger; correlation ID read from `X-Request-Id` or generated, returned in the response header, and carried into queue job data so worker logs share it.
- Global exception filter: every error response is `{ "error": { "code": "...", "message": "..." } }`. Upstream messages, stack traces and secrets never reach the client.
- Logger redacts `GEMINI_API_KEY`, `x-goog-api-key` and `authorization`.

AC

- [ ] Starting with `GEMINI_MODE=real` and no `GEMINI_API_KEY` exits with a clear message.
- [ ] One request produces API and worker log lines with the same correlation ID.
