import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { HealthService } from './health.service.js';

@Controller('health')
export class HealthController {
  constructor(@Inject(HealthService) private readonly health: HealthService) {}

  @Get('ready')
  async getReadiness() {
    if (!(await this.health.isReady())) {
      throw new ServiceUnavailableException({
        status: 'unavailable',
        service: 'flowpilot-api',
        database: 'down',
      });
    }
    return { status: 'ok', service: 'flowpilot-api', database: 'up' };
  }
}
