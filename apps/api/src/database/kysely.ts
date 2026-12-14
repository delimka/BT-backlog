import { CamelCasePlugin, Kysely, PostgresDialect } from 'kysely';
import type { DatabaseConfig } from '../config';
import { createPool } from './database.module';
import type { Database } from './schema';

/** A typed query builder over its own connection pool (2 s connection and query timeouts). Call `destroy()` when done. */
export function createKysely(config: DatabaseConfig): Kysely<Database> {
  return new Kysely<Database>({
    dialect: new PostgresDialect({ pool: createPool(config) }),
    plugins: [new CamelCasePlugin()],
  });
}
