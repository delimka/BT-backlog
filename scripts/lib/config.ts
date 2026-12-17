// The backup and restore scripts' one configuration module (task 012): every tunable value with its default and
// bounds. The values live in the app's one configuration file, `backlog.config.json` at the repository root, in its
// `scripts` section (`backlog.config.example.json` lists them); only the database user and name come from `.env`,
// which Docker Compose reads too. No other script module reads the file or `process.env`. docs/settings.md lists them.
import { existsSync, readFileSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';

/** Repository root: this file lives in `scripts/lib/`. */
export const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
/** The configuration file at the repository root, and the variable that points elsewhere (tests, a second copy). */
export const CONFIG_FILE_NAME = 'backlog.config.json';
export const CONFIG_FILE_VARIABLE = 'BT_CONFIG_FILE';
const SECTION = 'scripts';
const SECTIONS = ['api', 'web', 'scripts'];
const NOTE = 'about';

export class ScriptConfigError extends Error {
  override name = 'ScriptConfigError';
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;

interface IntegerSpec { kind: 'integer'; default: number; min: number; max: number; unit: string }
interface TextSpec { kind: 'name' | 'relativePath'; default: string }

export const SCRIPT_SETTINGS = {
  /** A local backlog database is small; a hung Docker call must not block forever. */
  commandTimeoutMs: { kind: 'integer', default: 10 * MINUTE, min: SECOND, max: DAY, unit: 'ms' },
  /** One short query (existence and emptiness checks). */
  queryTimeoutMs: { kind: 'integer', default: 30 * SECOND, min: SECOND, max: 10 * MINUTE, unit: 'ms' },
  /** Where `db:backup` writes when no file is given; relative to the repository and ignored by Git. */
  backupFolder: { kind: 'relativePath', default: 'backups' },
  /** The Docker Compose service that runs PostgreSQL (docker-compose.yml). */
  databaseService: { kind: 'name', default: 'db' },
} as const satisfies Record<string, IntegerSpec | TextSpec>;

export interface ScriptSettings {
  commandTimeoutMs: number;
  queryTimeoutMs: number;
  backupFolder: string;
  databaseService: string;
}

const SERVICE_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Where a script setting is set in the configuration file. */
export const scriptSettingPlace = (key: string) => `${SECTION}.${key}`;

/** The configuration file: `BT_CONFIG_FILE` (relative to the repository root), or `backlog.config.json` there. */
export function configFilePath(env: NodeJS.ProcessEnv = process.env): string {
  const chosen = env[CONFIG_FILE_VARIABLE]?.trim();
  return resolve(REPO_ROOT, chosen === undefined || chosen === '' ? CONFIG_FILE_NAME : chosen);
}

/** Reads the configuration file; a missing file is empty, so every value is its default. */
export function readConfigFile(path: string = configFilePath()): Record<string, unknown> {
  if (!existsSync(path)) return {};
  let root: unknown;
  try {
    root = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new ScriptConfigError(`${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isObject(root)) throw new ScriptConfigError(`${path} must hold a JSON object with the sections ${SECTIONS.join(', ')}`);
  return root;
}

/** Reads and checks every script setting; an invalid value stops the script, naming `scripts.key`. */
export function scriptSettings(root: Record<string, unknown> = readConfigFile()): ScriptSettings {
  const values: Record<string, unknown> = {};
  const invalid: string[] = [];
  const unknownSections = Object.keys(root).filter((name) => name !== NOTE && !SECTIONS.includes(name));
  if (unknownSections.length > 0) invalid.push(`${unknownSections.join(', ')} is not a section (sections: ${SECTIONS.join(', ')})`);
  const section = root[SECTION] ?? {};
  if (!isObject(section)) throw new ScriptConfigError(`${SECTION} must be an object of settings (see docs/settings.md)`);
  for (const key of Object.keys(section)) if (!Object.hasOwn(SCRIPT_SETTINGS, key)) invalid.push(`${scriptSettingPlace(key)} is not a setting of the scripts`);
  for (const [key, spec] of Object.entries(SCRIPT_SETTINGS) as [keyof ScriptSettings, IntegerSpec | TextSpec][]) {
    const entry = section[key];
    const raw = isObject(entry) && Object.hasOwn(entry, 'value') ? entry['value'] : entry;
    values[key] = spec.default;
    if (raw === undefined || raw === null) continue;
    const place = scriptSettingPlace(key);
    if (spec.kind === 'integer') {
      if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < spec.min || raw > spec.max) invalid.push(`${place} must be a whole number from ${spec.min} to ${spec.max} (${spec.unit})`);
      else values[key] = raw;
    } else if (typeof raw !== 'string' || raw.trim() === '') {
      invalid.push(`${place} must be text`);
    } else if (spec.kind === 'name') {
      if (!SERVICE_NAME.test(raw.trim())) invalid.push(`${place} must be a Docker Compose service name`);
      else values[key] = raw.trim();
    } else {
      const path = raw.trim().replaceAll('\\', '/');
      if (posix.isAbsolute(path) || path.includes(':') || path.split('/').includes('..')) invalid.push(`${place} must be a folder inside the repository`);
      else values[key] = raw.trim();
    }
  }
  if (invalid.length > 0) throw new ScriptConfigError(`Invalid settings in ${CONFIG_FILE_NAME}: ${invalid.join('; ')} (see docs/settings.md)`);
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
