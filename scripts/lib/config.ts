// The backup and restore scripts' one configuration module (task 012): every tunable value with its default,
// bounds and environment variable, read when a script starts. No other script module reads `process.env`.
// docs/settings.md lists them.
import { existsSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';

/** Repository root: this file lives in `scripts/lib/`. */
export const REPO_ROOT = resolve(import.meta.dirname, '..', '..');

export class ScriptConfigError extends Error {
  override name = 'ScriptConfigError';
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;

interface IntegerSpec { kind: 'integer'; env: string; default: number; min: number; max: number; unit: string }
interface TextSpec { kind: 'name' | 'relativePath'; env: string; default: string }

export const SCRIPT_SETTINGS = {
  /** A local backlog database is small; a hung Docker call must not block forever. */
  commandTimeoutMs: { kind: 'integer', env: 'BT_DB_COMMAND_TIMEOUT_MS', default: 10 * MINUTE, min: SECOND, max: DAY, unit: 'ms' },
  /** One short query (existence and emptiness checks). */
  queryTimeoutMs: { kind: 'integer', env: 'BT_DB_QUERY_TIMEOUT_MS', default: 30 * SECOND, min: SECOND, max: 10 * MINUTE, unit: 'ms' },
  /** Where `db:backup` writes when no file is given; relative to the repository and ignored by Git. */
  backupFolder: { kind: 'relativePath', env: 'BT_BACKUP_FOLDER', default: 'backups' },
  /** The Docker Compose service that runs PostgreSQL (docker-compose.yml). */
  databaseService: { kind: 'name', env: 'BT_DB_SERVICE', default: 'db' },
} as const satisfies Record<string, IntegerSpec | TextSpec>;

export interface ScriptSettings {
  commandTimeoutMs: number;
  queryTimeoutMs: number;
  backupFolder: string;
  databaseService: string;
}

const SERVICE_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;

/** Reads and checks every script setting; an invalid value stops the script with the variable's name. */
export function scriptSettings(env: NodeJS.ProcessEnv = process.env): ScriptSettings {
  const values: Record<string, unknown> = {};
  const invalid: string[] = [];
  for (const [key, spec] of Object.entries(SCRIPT_SETTINGS) as [keyof ScriptSettings, IntegerSpec | TextSpec][]) {
    const raw = env[spec.env]?.trim();
    values[key] = spec.default;
    if (raw === undefined || raw === '') continue;
    if (spec.kind === 'integer') {
      const number = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
      if (!Number.isSafeInteger(number) || number < spec.min || number > spec.max) invalid.push(`${spec.env} must be a whole number from ${spec.min} to ${spec.max} (${spec.unit})`);
      else values[key] = number;
    } else if (spec.kind === 'name') {
      if (!SERVICE_NAME.test(raw)) invalid.push(`${spec.env} must be a Docker Compose service name`);
      else values[key] = raw;
    } else {
      const path = raw.replaceAll('\\', '/');
      if (posix.isAbsolute(path) || path.includes(':') || path.split('/').includes('..')) invalid.push(`${spec.env} must be a folder inside the repository`);
      else values[key] = raw;
    }
  }
  if (invalid.length > 0) throw new ScriptConfigError(`${invalid.join('; ')} (see docs/settings.md)`);
  return values as unknown as ScriptSettings;
}

export interface DbTarget {
  /** Database role inside the container (POSTGRES_USER). */
  user: string;
  /** Database name. Lowercase letters, digits and underscores only. */
  database: string;
}

/** Loads the repository root `.env` when present. Variables already set in the environment win. */
export function loadRootEnv(): void {
  const envFile = join(REPO_ROOT, '.env');
  if (existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }
}

/** Reads POSTGRES_USER and POSTGRES_DB. Error messages name missing variables, never their values. */
export function readDbEnv(env: NodeJS.ProcessEnv): DbTarget {
  const user = env.POSTGRES_USER?.trim() ?? '';
  const database = env.POSTGRES_DB?.trim() ?? '';
  const missing = [user === '' ? 'POSTGRES_USER' : '', database === '' ? 'POSTGRES_DB' : ''].filter(Boolean);
  if (missing.length > 0) {
    throw new ScriptConfigError(`Missing environment variables: ${missing.join(', ')} (see .env.example)`);
  }
  return { user, database };
}
