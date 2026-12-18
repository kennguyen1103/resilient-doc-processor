import { type DynamicModule, Global, Module } from '@nestjs/common';
import { AppConfig } from '../../config/app-config';
import { createLogger, LOGGER } from './logger';

@Global()
@Module({})
export class LoggingModule {
  static forRoot(service: 'api' | 'worker'): DynamicModule {
    return {
      module: LoggingModule,
      providers: [
        {
          provide: LOGGER,
          inject: [AppConfig],
          useFactory: (config: AppConfig) => createLogger({ level: config.logLevel, service }),
        },
      ],
      exports: [LOGGER],
    };
  }
}
