# T19 Scenario scripts and sample documents

- **Depends on:** [T17](T17-submission-processor.md), [T18](T18-manual-retry.md)
- **ADRs:** none
- **Status:** Not started

- `samples/`: synthetic invoice (PDF), receipt (PNG), corrupt PDF. No real customer data.
- `scripts/scenario.sh <name>`: sets the mock scenario (restarts `worker` with the env for Gemini scenarios, calls `/__admin/scenario` for vendor ones), uploads a sample, polls status until it ends, prints the attempt history.
- Scenarios: `happy`, `gemini-429`, `gemini-invalid`, `gemini-slow` (deadline shortened to 60 s), `vendor-down` (`docker compose stop mock-vendor`, wait, start).

AC

- [ ] Each scenario ends in the documented status; the README shows the expected output.
