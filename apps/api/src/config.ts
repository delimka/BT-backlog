import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * The API is a local tool without authentication, so it only ever listens on the loopback interface.
 * This is deliberately a constant and not read from the environment.
 */
export const LISTEN_HOST = '127.0.0.1';

/** The Docker database publishes its port on the loopback interface only (see docker-compose.yml). */
const DATABASE_HOST = '127.0.0.1';
const DEFAULT_API_PORT = 3001;
const DEFAULT_POSTGRES_PORT = 5433;

export interface DatabaseConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
}

export interface ApiConfig {
  port: number;
  database: DatabaseConfig;
}

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** Walks up from `start` to the directory that holds `pnpm-workspace.yaml`. */
export function findWorkspaceRoot(start: string): string | undefined {
  let current = start;
  for (;;) {
    if (existsSync(join(current, 'pnpm-workspace.yaml'))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
}

/** Loads the workspace root `.env` file when it exists. Variables already set in the environment win. */
export function loadRootEnv(start: string = process.cwd()): void {
  const root = findWorkspaceRoot(start);
  if (root === undefined) {
    return;
  }
  const envFile = join(root, '.env');
  if (existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }
}

function parsePort(name: string, value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') {
    return fallback;
  }
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new ConfigError(`${name} must be a port number between 0 and 65535`);
  }
  return port;
}

/** Reads the API configuration. Error messages name missing variables but never print their values. */
export function readApiConfig(env: NodeJS.ProcessEnv): ApiConfig {
  const required = ['POSTGRES_USER', 'POSTGRES_PASSWORD', 'POSTGRES_DB'] as const;
  const missing = required.filter((name) => (env[name] ?? '').trim() === '');
  if (missing.length > 0) {
    throw new ConfigError(`Missing environment variables: ${missing.join(', ')} (see .env.example)`);
  }
  return {
    port: parsePort('API_PORT', env.API_PORT, DEFAULT_API_PORT),
    database: {
      host: DATABASE_HOST,
      port: parsePort('POSTGRES_PORT', env.POSTGRES_PORT, DEFAULT_POSTGRES_PORT),
      user: env.POSTGRES_USER ?? '',
      password: env.POSTGRES_PASSWORD ?? '',
      database: env.POSTGRES_DB ?? '',
    },
  };
}
