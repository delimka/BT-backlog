import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Pool } from 'pg';
import { DATABASE_POOL } from '../database/database.module';

export type DatabaseState = 'up' | 'down';

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}

  async checkDatabase(): Promise<DatabaseState> {
    try {
      await this.pool.query('SELECT 1');
      return 'up';
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Database health check failed: ${message}`);
      return 'down';
    }
  }
}
