import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';

/** `GET /health` for the API process. */
@Module({ controllers: [HealthController] })
export class HealthModule {}
