import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Kysely } from 'kysely';
import { Client } from 'pg';
import { CONFIG_FILE_NAME, findWorkspaceRoot, loadRootEnv, readApiConfig, type ApiConfig } from '../../src/config';
import { createKysely } from '../../src/database/kysely';
import type { Database } from '../../src/database/schema';
import { testDatabaseEnv } from './test-settings';

export const DATABASE_SETUP_HINT =
  'Database tests need the Docker database: copy .env.example to .env, fill in the values, ' +
  'then run `docker compose up -d --wait db`.';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Loads the root .env and checks that the test database answers, so a missing .env or a stopped container
 * fails the test file with one clear message instead of assertion errors deeper in the tests.
 */
export async function requireTestDatabase(start: string): Promise<ApiConfig> {
  loadRootEnv(start);
  let config: ApiConfig;
  try {
    // The developer's configuration file is not read: tests use the defaults and their own temporary files.
    config = readApiConfig(testDatabaseEnv(), {}, CONFIG_FILE_NAME);
  } catch (error) {
    const root = findWorkspaceRoot(start);
    const noEnvFile = root !== undefined && !existsSync(join(root, '.env')) ? ' No .env file found.' : '';
    throw new Error(`${DATABASE_SETUP_HINT}${noEnvFile} ${errorMessage(error)}`);
  }

  const { host, port, user, password, database } = config.database;
  const client = new Client({
    host,
    port,
    user,
    password,
    database,
    connectionTimeoutMillis: config.database.timeoutMs,
    query_timeout: config.database.timeoutMs,
  });
  try {
    await client.connect();
    await client.query('SELECT 1');
  } catch (error) {
    throw new Error(`${DATABASE_SETUP_HINT} Cannot reach PostgreSQL on ${host}:${port}: ${errorMessage(error)}`);
  } finally {
    await client.end().catch(() => undefined);
  }
  return config;
}

export interface TestDatabase {
  name: string;
  db: Kysely<Database>;
  /** Closes the pool and drops the database. */
  drop(): Promise<void>;
}

async function admin(config: ApiConfig, statement: string): Promise<void> {
  const client = new Client({ ...config.database, database: 'postgres', connectionTimeoutMillis: config.database.timeoutMs });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}

/**
 * Creates an empty, uniquely named database for one test file, so tests run against real PostgreSQL in
 * parallel without touching the main database. The name is generated here, never taken from input.
 */
export async function createTestDatabase(config: ApiConfig): Promise<TestDatabase> {
  const name = `bt_backlog_test_${randomBytes(6).toString('hex')}`;
  await admin(config, `CREATE DATABASE ${name}`);
  const db = createKysely({ ...config.database, database: name });
  return {
    name,
    db,
    async drop() {
      await db.destroy();
      await admin(config, `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    },
  };
}
