import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './app/worker.module';
import { LOGGER, type AppLogger } from './common/logging/logger';
import { PinoNestLogger } from './common/logging/pino-nest-logger';
import { loadConfigOrExit } from './config/app-config';
import { EXTRACTION_QUEUE, SUBMISSION_QUEUE } from './queue/queue-names';

async function bootstrap(): Promise<void> {
  // Validate the environment before Nest boots; exits with the list of problems.
  const config = loadConfigOrExit();

  // Application context only: the worker exposes no HTTP server.
  const app = await NestFactory.createApplicationContext(WorkerModule, { bufferLogs: true });
  const logger = app.get<AppLogger>(LOGGER);
  app.useLogger(new PinoNestLogger(logger));
  app.enableShutdownHooks();
  await app.init();
  logger.info(
    {
      queues: {
        [EXTRACTION_QUEUE]: { concurrency: config.queue.extractionConcurrency },
        [SUBMISSION_QUEUE]: { concurrency: config.queue.submissionConcurrency },
      },
      geminiMode: config.gemini.mode,
    },
    'worker ready',
  );

  // Keep the process alive until a shutdown signal, even before queue consumers hold the
  // event loop open. On SIGTERM/SIGINT Nest's shutdown hooks close the app and exit.
  setInterval(() => undefined, 1 << 30);
}

void bootstrap();
