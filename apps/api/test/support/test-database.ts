import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { findWorkspaceRoot, loadRootEnv, readApiConfig, type ApiConfig } from '../../src/config';
import { DATABASE_TIMEOUT_MS } from '../../src/database/database.module';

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
    config = readApiConfig(process.env);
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
    connectionTimeoutMillis: DATABASE_TIMEOUT_MS,
    query_timeout: DATABASE_TIMEOUT_MS,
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
