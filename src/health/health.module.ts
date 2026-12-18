import { Inject, Module, type OnModuleDestroy } from '@nestjs/common';
import { AppConfig } from '../config/app-config';
import { createHealthRedisClient, HEALTH_REDIS, type HealthRedisClient } from './health-redis';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';

/** `GET /health` for the API process. */
@Module({
  controllers: [HealthController],
  providers: [
    HealthService,
    { provide: HEALTH_REDIS, inject: [AppConfig], useFactory: createHealthRedisClient },
  ],
})
export class HealthModule implements OnModuleDestroy {
  constructor(@Inject(HEALTH_REDIS) private readonly redis: HealthRedisClient) {}

  onModuleDestroy(): void {
    this.redis.disconnect();
  }
}
