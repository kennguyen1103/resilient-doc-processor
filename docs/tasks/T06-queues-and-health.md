# T06 Queues and health

- **Depends on:** [T04](T04-docker-image-and-compose.md)
- **ADRs:** none
- **Status:** Not started

- `src/queue/queue.module.ts`: `BullModule.forRoot` with Redis from config; queues `extraction` and `submission`.
- Default job options: no BullMQ auto-retry (`attempts: 1`, retries are scheduled by our processors), `removeOnComplete` and `removeOnFail` by age (7 days).
- `GET /health`: checks MySQL (`SELECT 1`) and Redis (`PING`), returns 200 or 503 with which dependency failed.
- Worker logs `worker ready` with the queues and concurrency it listens on.

AC

- [ ] Stopping Redis makes `/health` return 503 naming Redis.
