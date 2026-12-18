import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './app/worker.module';
import { LOGGER, type AppLogger } from './common/logging/logger';
import { PinoNestLogger } from './common/logging/pino-nest-logger';
import { loadConfigOrExit } from './config/app-config';

async function bootstrap(): Promise<void> {
  // Validate the environment before Nest boots; exits with the list of problems.
  const config = loadConfigOrExit();

  // Application context only: the worker exposes no HTTP server.
  const app = await NestFactory.createApplicationContext(WorkerModule, { bufferLogs: true });
  const logger = app.get<AppLogger>(LOGGER);
  app.useLogger(new PinoNestLogger(logger));
  app.enableShutdownHooks();
  logger.info({ geminiMode: config.gemini.mode }, 'worker started');
}

void bootstrap();
