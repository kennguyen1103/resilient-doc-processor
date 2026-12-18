import { Controller, Get } from '@nestjs/common';

/**
 * Liveness probe used by the Docker `HEALTHCHECK`.
 * T06 adds the MySQL and Redis checks and the 503 response naming the failed dependency.
 */
@Controller('health')
export class HealthController {
  @Get()
  check(): { status: 'ok' } {
    return { status: 'ok' };
  }
}
