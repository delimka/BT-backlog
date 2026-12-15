import { Inject, Logger, Module, type DynamicModule, type OnApplicationShutdown } from '@nestjs/common';
import { CamelCasePlugin, Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import type { DatabaseConfig } from '../config';
import type { Database } from './schema';

export const DATABASE_POOL = Symbol('DATABASE_POOL');
/** The typed query builder over `DATABASE_POOL`; the module closes the pool on shutdown. */
export const KYSELY = Symbol('KYSELY');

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

/** A typed query builder over an existing pool. Destroying it ends the pool. */
export function kyselyOverPool(pool: Pool): Kysely<Database> {
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }), plugins: [new CamelCasePlugin()] });
}

@Module({})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}

  static forRoot(config: DatabaseConfig): DynamicModule {
    return {
      module: DatabaseModule,
      global: true,
      providers: [
        { provide: DATABASE_POOL, useFactory: () => createPool(config) },
        { provide: KYSELY, useFactory: kyselyOverPool, inject: [DATABASE_POOL] },
      ],
      exports: [DATABASE_POOL, KYSELY],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
