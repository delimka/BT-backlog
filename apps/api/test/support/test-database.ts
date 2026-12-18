import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Kysely } from 'kysely';
import { Client, type ClientConfig } from 'pg';
import { inject } from 'vitest';
import { CONFIG_FILE_NAME, findWorkspaceRoot, loadRootEnv, readApiConfig, type ApiConfig } from '../../src/config';
import { createKysely } from '../../src/database/kysely';
import type { Database } from '../../src/database/schema';
import type { TestSettings } from './test-run-settings.mjs';
import { testDatabaseEnv } from './test-settings';

declare module 'vitest' {
  export interface ProvidedContext {
    /** The test settings (`test-run-settings.mts`), read once by vitest.config.mts. */
    testSettings: TestSettings;
  }
}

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

  const settings = inject('testSettings');
  // Every test connection waits the test timeout, not the app's own `api.databaseTimeoutMs` (which stays unchanged):
  // many test files start at once against one database.
  const testConfig: ApiConfig = { ...config, database: { ...config.database, timeoutMs: settings.databaseTimeoutMs } };
  const { host, port } = testConfig.database;
  try {
    await waitForDatabase(testConfig, settings);
  } catch (error) {
    throw new Error(`${DATABASE_SETUP_HINT} Cannot reach PostgreSQL on ${host}:${port}: ${errorMessage(error)}`);
  }
  return testConfig;
}

/** Errors a database that was just started, or is busy, gives before it answers: worth another attempt. */
const TRANSIENT_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', '57P03', '53300']);
const isTransient = (error: unknown) =>
  (typeof error === 'object' && error !== null && TRANSIENT_CODES.has(String((error as { code?: unknown }).code))) ||
  /timeout|Connection terminated/i.test(errorMessage(error));

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Waits until `SELECT 1` works on the admin connection, trying again after a transient error until the ready timeout
 * has passed. A container reports healthy before it answers every connection in time, so the first test files after
 * `docker compose up` otherwise failed with `timeout expired`. A wrong password or database name fails at once.
 */
export async function waitForDatabase(config: ApiConfig, settings: Pick<TestSettings, 'databaseReadyTimeoutMs' | 'databaseReadyIntervalMs'>): Promise<void> {
  const deadline = Date.now() + settings.databaseReadyTimeoutMs;
  for (let attempt = 1; ; attempt += 1) {
    try {
      await admin(config, 'SELECT 1');
      return;
    } catch (error) {
      if (!isTransient(error) || Date.now() + settings.databaseReadyIntervalMs > deadline) {
        throw new Error(`${errorMessage(error)} (after ${attempt} attempt${attempt === 1 ? '' : 's'})`);
      }
      await sleep(settings.databaseReadyIntervalMs);
    }
  }
}

export interface TestDatabase {
  name: string;
  db: Kysely<Database>;
  /** Closes the pool and drops the database. */
  drop(): Promise<void>;
}

/** A connection to the `postgres` database, which creates and drops the test databases. */
function adminConnection(config: ApiConfig): ClientConfig {
  const { timeoutMs, poolSize: _poolSize, ...database } = config.database;
  return { ...database, database: 'postgres', connectionTimeoutMillis: timeoutMs, query_timeout: timeoutMs };
}

async function admin(config: ApiConfig, statement: string): Promise<void> {
  const client = new Client(adminConnection(config));
  try {
    await client.connect();
    await client.query(statement);
  } finally {
    await client.end().catch(() => undefined);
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
