import { ApiProperty } from '@nestjs/swagger';
import type { DependencyState, HealthReport } from './health.service';

const DEPENDENCY_STATES = ['up', 'down'] as const;

export class HealthChecksDto {
  @ApiProperty({ enum: DEPENDENCY_STATES, example: 'up' })
  mysql!: DependencyState;

  @ApiProperty({ enum: DEPENDENCY_STATES, example: 'up' })
  redis!: DependencyState;
}

/** Documents `HealthReport` (not the error envelope: 503 uses the same shape). */
export class HealthReportDto implements HealthReport {
  @ApiProperty({ enum: ['ok', 'error'], example: 'ok' })
  status!: 'ok' | 'error';

  @ApiProperty({ type: HealthChecksDto })
  checks!: HealthChecksDto;
}
