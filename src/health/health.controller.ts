import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { HealthReportDto } from './health-report.dto';
import { type HealthReport, HealthService } from './health.service';

/**
 * Readiness of the API's dependencies, also used by the Docker `HEALTHCHECK`.
 * 200 when MySQL and Redis are up, otherwise 503 with the dependency that is down.
 */
@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get()
  @ApiOperation({ summary: 'Readiness of MySQL and Redis' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'All dependencies are up.',
    type: HealthReportDto,
    example: { status: 'ok', checks: { mysql: 'up', redis: 'up' } },
  })
  @ApiResponse({
    status: HttpStatus.SERVICE_UNAVAILABLE,
    description: 'At least one dependency is down.',
    type: HealthReportDto,
    example: { status: 'error', checks: { mysql: 'up', redis: 'down' } },
  })
  async check(@Res({ passthrough: true }) res: Response): Promise<HealthReport> {
    const report = await this.health.check();
    res.status(report.status === 'ok' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return report;
  }
}
