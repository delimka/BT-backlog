import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import type { Response } from 'express';
import { HealthService, type DatabaseState } from './health.service';

export interface HealthResponse {
  status: 'ok' | 'error';
  database: DatabaseState;
}

@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get()
  async get(@Res({ passthrough: true }) response: Response): Promise<HealthResponse> {
    const database = await this.health.checkDatabase();
    if (database === 'up') {
      return { status: 'ok', database };
    }
    response.status(HttpStatus.SERVICE_UNAVAILABLE);
    return { status: 'error', database };
  }
}
