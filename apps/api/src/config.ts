import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join, posix } from 'node:path';

/**
 * The API's one configuration module (task 012). Every tunable value of the API is listed in `SETTINGS` with its
 * default, unit, bounds and environment variable; no other module holds these values. Restart settings come from
 * the environment only. Run-time settings start from the environment (or the default) and can be changed in the
 * app's settings page; the database copy wins and takes effect without a restart. `docs/settings.md` lists them all.
 */

/**
 * Not settings: the API is a local tool without authentication, so it only ever listens on the loopback interface,
 * and the Docker database publishes its port on the loopback interface only (docker-compose.yml). Changing either
 * would expose the data to the network, so they are deliberately fixed.
 */
export const LISTEN_HOST = '127.0.0.1';
const DATABASE_HOST = '127.0.0.1';

/** Not a setting: the exit code the runtime documents for "every provider is out of usage" (runtime protocol). */
export const RUNTIME_OUT_OF_USAGE_EXIT = 75;

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** Restart settings are read once at start; run-time settings are read again on every use. */
export type SettingScope = 'restart' | 'runtime';
export type SettingGroup = 'server' | 'database' | 'runs' | 'discovery' | 'live' | 'files';

interface SpecBase {
  label: string;
  /** Shown after the value: "ms", "bytes", "port". Empty for text values. */
  unit: string;
  env: string;
  scope: SettingScope;
  group: SettingGroup;
  /** Never shown or returned; the page shows only whether it is set. */
  secret?: boolean;
}

export type SettingSpec =
  | (SpecBase & { kind: 'integer'; default: number; min: number; max: number })
  /** Free text; `required` values have no default and must be set in the environment. */
  | (SpecBase & { kind: 'text'; default: string; required?: boolean })
  | (SpecBase & { kind: 'choice'; default: string; choices: readonly string[] })
  /** An absolute path on this computer, or not set (null). */
  | (SpecBase & { kind: 'absolutePath'; default: null })
  /** A path inside a workspace, with forward or back slashes, never leaving it. */
  | (SpecBase & { kind: 'relativePath'; default: string })
  /** A single file or folder name. */
  | (SpecBase & { kind: 'fileName'; default: string });

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const KIB = 1024;
const MIB = 1024 * KIB;

export const SETTINGS = {
  apiPort: { kind: 'integer', label: 'API port', unit: 'port', env: 'API_PORT', scope: 'restart', group: 'server', default: 3001, min: 0, max: 65535 },
  logLevel: {
    kind: 'choice', label: 'API log level', unit: '', env: 'BT_LOG_LEVEL', scope: 'restart', group: 'server', default: 'info',
    choices: ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'],
  },
  runtimeEntry: { kind: 'absolutePath', label: 'Agent runtime entry point (src/run-task.ts)', unit: '', env: 'BT_RUNTIME_ENTRY', scope: 'restart', group: 'runs', default: null },

  databasePort: { kind: 'integer', label: 'Database port', unit: 'port', env: 'POSTGRES_PORT', scope: 'restart', group: 'database', default: 5433, min: 1, max: 65535 },
  databaseUser: { kind: 'text', label: 'Database user', unit: '', env: 'POSTGRES_USER', scope: 'restart', group: 'database', default: '', required: true },
  databasePassword: { kind: 'text', label: 'Database password', unit: '', env: 'POSTGRES_PASSWORD', scope: 'restart', group: 'database', default: '', required: true, secret: true },
  databaseName: { kind: 'text', label: 'Database name', unit: '', env: 'POSTGRES_DB', scope: 'restart', group: 'database', default: '', required: true },
  databasePoolSize: { kind: 'integer', label: 'Database connections', unit: 'connections', env: 'BT_DATABASE_POOL_SIZE', scope: 'restart', group: 'database', default: 10, min: 1, max: 100 },
  databaseTimeoutMs: { kind: 'integer', label: 'Database connect and query timeout', unit: 'ms', env: 'BT_DATABASE_TIMEOUT_MS', scope: 'restart', group: 'database', default: 2 * SECOND, min: 100, max: MINUTE },

  agentProfile: { kind: 'absolutePath', label: 'Agent profile passed to the runtime', unit: '', env: 'BT_AGENT_PROFILE', scope: 'runtime', group: 'runs', default: null },
  quotaThresholdPercent: { kind: 'integer', label: 'Usage threshold for switching provider', unit: '%', env: 'BT_QUOTA_THRESHOLD_PERCENT', scope: 'runtime', group: 'runs', default: 85, min: 1, max: 100 },
  runTimeoutSeconds: { kind: 'integer', label: 'Time limit per provider attempt', unit: 's', env: 'BT_RUN_TIMEOUT_SECONDS', scope: 'runtime', group: 'runs', default: HOUR / SECOND, min: 1, max: 7 * 24 * HOUR / SECOND },
  launchGraceMs: { kind: 'integer', label: 'Time a started runtime has to record its process', unit: 'ms', env: 'BT_RUN_LAUNCH_GRACE_MS', scope: 'runtime', group: 'runs', default: MINUTE, min: SECOND, max: HOUR },
  pollIntervalMs: { kind: 'integer', label: 'Run events polling interval', unit: 'ms', env: 'BT_RUN_POLL_INTERVAL_MS', scope: 'runtime', group: 'runs', default: 500, min: 100, max: MINUTE },
  eventChunksPerPoll: { kind: 'integer', label: 'Event chunks read per run per poll', unit: 'chunks', env: 'BT_RUN_EVENT_CHUNKS_PER_POLL', scope: 'runtime', group: 'runs', default: 4, min: 1, max: 100 },
  maxReadBytes: { kind: 'integer', label: 'Largest event chunk read at once', unit: 'bytes', env: 'BT_RUN_MAX_READ_BYTES', scope: 'runtime', group: 'runs', default: MIB, min: KIB, max: 16 * MIB },
  logReadBytes: { kind: 'integer', label: 'Runtime log tail read for a failure reason', unit: 'bytes', env: 'BT_RUN_LOG_READ_BYTES', scope: 'runtime', group: 'runs', default: 64 * KIB, min: KIB, max: MIB },
  logLineLimit: { kind: 'integer', label: 'Longest runtime log line in a failure reason', unit: 'characters', env: 'BT_RUN_LOG_LINE_LIMIT', scope: 'runtime', group: 'runs', default: 500, min: 1, max: 20_000 },
  defaultProfileName: { kind: 'text', label: 'Profile name shown when no profile is set', unit: '', env: 'BT_DEFAULT_PROFILE_NAME', scope: 'runtime', group: 'runs', default: 'runtime default' },

  scanIntervalMs: { kind: 'integer', label: 'External run scan interval', unit: 'ms', env: 'BT_SCAN_INTERVAL_MS', scope: 'runtime', group: 'discovery', default: 5 * SECOND, min: 100, max: 5 * MINUTE },
  scanBatchSize: { kind: 'integer', label: 'New run folders read per scan, per runs folder', unit: 'folders', env: 'BT_SCAN_BATCH_SIZE', scope: 'runtime', group: 'discovery', default: 20, min: 1, max: 1000 },
  startScanLimit: { kind: 'integer', label: 'Newest unread run folders read before a run start', unit: 'folders', env: 'BT_START_SCAN_LIMIT', scope: 'runtime', group: 'discovery', default: 50, min: 1, max: 10_000 },
  externalIdleMs: { kind: 'integer', label: 'Silence before an external run without a live runner ends', unit: 'ms', env: 'BT_EXTERNAL_IDLE_MS', scope: 'runtime', group: 'discovery', default: 15 * SECOND, min: SECOND, max: HOUR },
  missingEventsGraceMs: { kind: 'integer', label: 'Time a new run folder has to write its events file', unit: 'ms', env: 'BT_MISSING_EVENTS_GRACE_MS', scope: 'runtime', group: 'discovery', default: 15 * SECOND, min: SECOND, max: HOUR },
  folderRetryMs: { kind: 'integer', label: 'Wait before an unreadable run folder is read again', unit: 'ms', env: 'BT_FOLDER_RETRY_MS', scope: 'runtime', group: 'discovery', default: MINUTE, min: SECOND, max: 24 * HOUR },

  streamPollMs: { kind: 'integer', label: 'Live view database polling interval', unit: 'ms', env: 'BT_STREAM_POLL_MS', scope: 'runtime', group: 'live', default: 250, min: 50, max: MINUTE },
  streamRetryMs: { kind: 'integer', label: 'Live view reconnect delay', unit: 'ms', env: 'BT_STREAM_RETRY_MS', scope: 'runtime', group: 'live', default: SECOND, min: 100, max: MINUTE },
  streamLifetimeMs: { kind: 'integer', label: 'Live view connection lifetime before it reconnects', unit: 'ms', env: 'BT_STREAM_LIFETIME_MS', scope: 'runtime', group: 'live', default: MINUTE, min: SECOND, max: HOUR },
  streamHeartbeatMs: { kind: 'integer', label: 'Live view keep-alive interval', unit: 'ms', env: 'BT_STREAM_HEARTBEAT_MS', scope: 'runtime', group: 'live', default: 10 * SECOND, min: SECOND, max: 10 * MINUTE },
  eventsPageSize: { kind: 'integer', label: 'Run events per page', unit: 'events', env: 'BT_EVENTS_PAGE_SIZE', scope: 'runtime', group: 'live', default: 500, min: 10, max: 10_000 },

  runsFolder: { kind: 'relativePath', label: 'Runs folder within the run workspace', unit: '', env: 'BT_RUNS_FOLDER', scope: 'runtime', group: 'files', default: 'docs/.agent-runs' },
  handoffFile: { kind: 'relativePath', label: 'Shared handoff file within the run workspace', unit: '', env: 'BT_HANDOFF_FILE', scope: 'runtime', group: 'files', default: 'docs/HANDOFF.md' },
  eventsFile: { kind: 'fileName', label: 'Events file in a run folder', unit: '', env: 'BT_EVENTS_FILE', scope: 'runtime', group: 'files', default: 'events.jsonl' },
  lockFile: { kind: 'fileName', label: 'Runner lock file in the runs folder', unit: '', env: 'BT_LOCK_FILE', scope: 'runtime', group: 'files', default: 'runner.lock' },
  backlogFolder: { kind: 'fileName', label: 'Folder for the app\'s own run files in the runs folder', unit: '', env: 'BT_BACKLOG_FOLDER', scope: 'runtime', group: 'files', default: 'backlog' },
  taskFile: { kind: 'fileName', label: 'Task file written for an app run', unit: '', env: 'BT_TASK_FILE', scope: 'runtime', group: 'files', default: 'task.md' },
  logFile: { kind: 'fileName', label: 'Runtime output file of an app run', unit: '', env: 'BT_LOG_FILE', scope: 'runtime', group: 'files', default: 'runtime.log' },
  profileFile: { kind: 'fileName', label: 'Agent profile written for an app run', unit: '', env: 'BT_PROFILE_FILE', scope: 'runtime', group: 'files', default: 'profile.json' },
} as const satisfies Record<string, SettingSpec>;

export type SettingKey = keyof typeof SETTINGS;
type ValueOf<S> = S extends { kind: 'integer' } ? number : S extends { kind: 'absolutePath' } ? string | null : string;
export type Settings = { -readonly [K in SettingKey]: ValueOf<(typeof SETTINGS)[K]> };
export type RuntimeSettingKey = { [K in SettingKey]: (typeof SETTINGS)[K]['scope'] extends 'runtime' ? K : never }[SettingKey];
export type RestartSettingKey = Exclude<SettingKey, RuntimeSettingKey>;
/** The settings the run worker, the live view and the run start read on every use. */
export type RunSettings = Pick<Settings, RuntimeSettingKey>;

export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];
export const RUNTIME_SETTING_KEYS = SETTING_KEYS.filter((key) => SETTINGS[key].scope === 'runtime') as RuntimeSettingKey[];

export function settingSpec(key: SettingKey): SettingSpec {
  return SETTINGS[key];
}

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SETTINGS, key);
}

export const DEFAULT_SETTINGS = Object.fromEntries(SETTING_KEYS.map((key) => [key, SETTINGS[key].default])) as Settings;
export const DEFAULT_RUN_SETTINGS = Object.fromEntries(RUNTIME_SETTING_KEYS.map((key) => [key, SETTINGS[key].default])) as RunSettings;

/** A value that does not fit its setting; the message names the setting by its label. */
export class SettingValueError extends Error {
  override name = 'SettingValueError';
}

/**
 * Checks a value for a setting and returns it in its stored form (numbers as numbers, paths trimmed, an empty
 * optional path as null). `fromText` accepts the text form an environment variable or a form field has.
 */
export function checkSettingValue(key: SettingKey, value: unknown, fromText = false): Settings[SettingKey] {
  const spec = settingSpec(key);
  const text = typeof value === 'string' ? value.trim() : undefined;
  switch (spec.kind) {
    case 'integer': {
      const number = fromText && text !== undefined && /^-?\d+$/.test(text) ? Number(text) : value;
      if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < spec.min || number > spec.max) {
        throw new SettingValueError(`${spec.label} must be a whole number from ${spec.min} to ${spec.max}${spec.unit === '' ? '' : ` (${spec.unit})`}`);
      }
      return number;
    }
    case 'choice':
      if (text === undefined || !spec.choices.includes(text)) throw new SettingValueError(`${spec.label} must be one of ${spec.choices.join(', ')}`);
      return text;
    case 'absolutePath':
      if (value === null || text === '') return null;
      if (text === undefined || text.includes('\0') || !(isAbsolute(text) || /^[a-z]:[\\/]/i.test(text))) {
        throw new SettingValueError(`${spec.label} must be an absolute path on this computer, or empty`);
      }
      return text;
    case 'text':
      if (text === undefined || text === '' || text.includes('\0')) throw new SettingValueError(`${spec.label} must not be empty`);
      return spec.secret === true ? (value as string) : text;
    case 'relativePath':
    case 'fileName': {
      const path = (text ?? '').replaceAll('\\', '/');
      if (text === undefined || text === '' || text.includes('\0') || posix.isAbsolute(path) || path.includes(':') ||
          path.split('/').includes('..') || posix.normalize(path) === '.' || (spec.kind === 'fileName' && path.includes('/'))) {
        throw new SettingValueError(spec.kind === 'fileName'
          ? `${spec.label} must be a single file or folder name`
          : `${spec.label} must be a path inside the workspace, without ".." or a drive`);
      }
      return text;
    }
  }
}

export type SettingSource = 'default' | 'environment' | 'database';

/** What the environment set at start: every value, and where it came from. */
export interface StartSettings {
  values: Settings;
  sources: Record<SettingKey, Exclude<SettingSource, 'database'>>;
}

export interface DatabaseConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  poolSize: number;
  timeoutMs: number;
}

export interface ApiConfig {
  port: number;
  logLevel: string;
  database: DatabaseConfig;
  /** The runtime's entry point (`src/run-task.ts` in the runtime repository); null when runs are not set up. */
  runtimeEntry: string | null;
  settings: StartSettings;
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

/**
 * Reads every setting from the environment and checks it. A missing required variable or an invalid value stops
 * the start with the variable's name; values are never printed, so a password cannot leak into a log.
 */
export function readStartSettings(env: NodeJS.ProcessEnv): StartSettings {
  const values = { ...DEFAULT_SETTINGS } as Record<SettingKey, unknown>;
  const sources = {} as StartSettings['sources'];
  const missing: string[] = [];
  const invalid: string[] = [];
  for (const key of SETTING_KEYS) {
    const spec = settingSpec(key);
    const raw = env[spec.env];
    sources[key] = 'default';
    if (raw === undefined || raw.trim() === '') {
      if (spec.kind === 'text' && spec.required === true) missing.push(spec.env);
      continue;
    }
    try {
      values[key] = checkSettingValue(key, raw, true);
      sources[key] = 'environment';
    } catch (error) {
      invalid.push(`${spec.env}: ${(error as Error).message}`);
    }
  }
  if (missing.length > 0) throw new ConfigError(`Missing environment variables: ${missing.join(', ')} (see .env.example)`);
  if (invalid.length > 0) throw new ConfigError(`Invalid settings (see docs/settings.md): ${invalid.join('; ')}`);
  return { values: values as Settings, sources };
}

/** Reads the API configuration. Error messages name the variables but never print their values. */
export function readApiConfig(env: NodeJS.ProcessEnv): ApiConfig {
  const settings = readStartSettings(env);
  const { values } = settings;
  return {
    port: values.apiPort,
    logLevel: values.logLevel,
    database: {
      host: DATABASE_HOST,
      port: values.databasePort,
      user: values.databaseUser,
      password: values.databasePassword,
      database: values.databaseName,
      poolSize: values.databasePoolSize,
      timeoutMs: values.databaseTimeoutMs,
    },
    runtimeEntry: values.runtimeEntry,
    settings,
  };
}

/** The run-time part of the start settings: what the worker uses until it has read the database. */
export function runSettingsOf(values: Settings): RunSettings {
  return Object.fromEntries(RUNTIME_SETTING_KEYS.map((key) => [key, values[key]])) as RunSettings;
}
