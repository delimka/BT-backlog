import { Inject, Logger, Module, type DynamicModule, type OnApplicationShutdown } from '@nestjs/common';
import { Pool } from 'pg';
import type { DatabaseConfig } from '../config';

export const DATABASE_POOL = Symbol('DATABASE_POOL');

/** Upper bound for opening a connection and for a single query, in milliseconds. */
export const DATABASE_TIMEOUT_MS = 2000;

export function createPool(config: DatabaseConfig): Pool {
  const pool = new Pool({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    database: config.database,
    max: 10,
    connectionTimeoutMillis: DATABASE_TIMEOUT_MS,
    query_timeout: DATABASE_TIMEOUT_MS,
  });
  // An idle client can fail when the database restarts; without a listener that error would crash the process.
  pool.on('error', (error) => {
    new Logger('Database').error(`Idle database client failed: ${error.message}`);
  });
  return pool;
}

@Module({})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}

  static forRoot(config: DatabaseConfig): DynamicModule {
    return {
      module: DatabaseModule,
      global: true,
      providers: [{ provide: DATABASE_POOL, useFactory: () => createPool(config) }],
      exports: [DATABASE_POOL],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
