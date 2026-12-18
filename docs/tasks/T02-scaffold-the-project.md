# T02 Scaffold the project

- **Depends on:** none
- **ADRs:** [ADR-0003](../adr/0003-ports-and-adapters-for-external-dependencies.md)
- **Status:** Done

- NestJS 11 (CommonJS) + TypeScript (`strict: true`), Node 24 LTS.
- Two entrypoints: `src/main.api.ts` (HTTP) and `src/main.worker.ts` (`NestFactory.createApplicationContext`, no HTTP).
- Folder layout as in `CLAUDE.md`: plain NestJS feature modules. Only `src/ai-extraction/` and `src/vendor-submission/` have `ports/` and `adapters/` subfolders.
- ESLint + Prettier, with rules that enforce the ports-and-adapters boundary for Gemini and the vendor:
  - `no-restricted-imports`: `@google/genai` may be imported only under `src/ai-extraction/adapters/**`.
  - `no-restricted-imports`: modules under an `adapters/` folder may be imported only by the module that wires them (`src/ai-extraction/ai-extraction.module.ts`, `src/vendor-submission/vendor-submission.module.ts`), by files in the same `adapters/` folder, and by tests.
  - `no-restricted-globals`: `fetch` may be used only under `src/ai-extraction/adapters/**` and `src/vendor-submission/adapters/**`.
  - No other import restrictions: the rest of the code is ordinary NestJS, and services may use TypeORM and BullMQ directly.
- Jest with separate configs for unit (`test/unit`) and integration (`test/integration`).
- npm scripts: `build`, `start:api`, `start:worker`, `lint`, `test`, `test:integration`, `migration:run`, `migration:revert`, `api-docs`.

AC

- [x] `npm run lint`, `npm test` and `npm run build` pass on a clean clone.
- [x] Each of these fails lint (check each once, do not commit them):
  - a processor or service importing from `src/ai-extraction/adapters/...`;
  - `@google/genai` imported outside `src/ai-extraction/adapters/`;
  - `fetch` called outside an `adapters/` folder.
- [x] `src/ai-extraction/ai-extraction.module.ts` importing from its own `adapters/` folder passes lint.
