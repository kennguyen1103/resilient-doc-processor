import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ApiModule } from './app/api.module';
import { configureHttpApp } from './common/http/configure-http-app';
import { LOGGER, type AppLogger } from './common/logging/logger';
import { PinoNestLogger } from './common/logging/pino-nest-logger';
import { loadConfigOrExit } from './config/app-config';

async function bootstrap(): Promise<void> {
  // Validate the environment before Nest boots; exits with the list of problems.
  const config = loadConfigOrExit();

  const app = await NestFactory.create(ApiModule, { bufferLogs: true });
  const logger = app.get<AppLogger>(LOGGER);
  app.useLogger(new PinoNestLogger(logger));
  app.enableShutdownHooks();
  configureHttpApp(app);

  await app.listen(config.port);
  logger.info({ port: config.port, geminiMode: config.gemini.mode }, 'API listening');
}

void bootstrap();
