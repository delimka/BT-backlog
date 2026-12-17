import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, posix, resolve } from 'node:path';

/**
 * The API's one configuration module (task 012). Every tunable value of the API is listed in `SETTINGS` with its
 * default, unit and bounds; no other module holds these values. The values live in one file for the whole app,
 * `backlog.config.json` at the repository root, in its `api` section (`backlog.config.example.json` lists every
 * setting). Only the database's user, password, name and port come from the environment (`.env`), because Docker
 * Compose reads them too. Restart settings are read once at start; run-time settings are read from the file again
 * when it changes, whether the settings page or a person edited it. `docs/settings.md` lists them all.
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

/**
 * The configuration file: its name at the repository root, and the variable that points elsewhere (tests, or a
 * second copy of the app). The file's own location cannot be a setting inside it.
 */
export const CONFIG_FILE_NAME = 'backlog.config.json';
export const CONFIG_FILE_VARIABLE = 'BT_CONFIG_FILE';
/** The file's sections: one per part of the app. A top-level `about` is a note for people and is not read. */
export const CONFIG_SECTIONS = ['api', 'web', 'scripts'] as const;
const CONFIG_NOTE = 'about';
export const API_SECTION = 'api';

/**
 * Variables that set values before the configuration file (task 012, until 2026-12-17), and where each value is set
 * now. Not settings: a start stops while `.env` or the environment still sets one, so a value is never ignored silently.
 */
export const MOVED_VARIABLES: Readonly<Record<string, string>> = {
  API_PORT: 'api.apiPort', BT_LOG_LEVEL: 'api.logLevel', BT_RUNTIME_ENTRY: 'api.runtimeEntry',
  BT_DATABASE_POOL_SIZE: 'api.databasePoolSize', BT_DATABASE_TIMEOUT_MS: 'api.databaseTimeoutMs',
  BT_AGENT_PROFILE: 'api.agentProfile', BT_QUOTA_THRESHOLD_PERCENT: 'api.quotaThresholdPercent',
  BT_RUN_TIMEOUT_SECONDS: 'api.runTimeoutSeconds', BT_RUN_LAUNCH_GRACE_MS: 'api.launchGraceMs',
  BT_RUN_POLL_INTERVAL_MS: 'api.pollIntervalMs', BT_RUN_EVENT_CHUNKS_PER_POLL: 'api.eventChunksPerPoll',
  BT_RUN_MAX_READ_BYTES: 'api.maxReadBytes', BT_RUN_LOG_READ_BYTES: 'api.logReadBytes', BT_RUN_LOG_LINE_LIMIT: 'api.logLineLimit',
  BT_DEFAULT_PROFILE_NAME: 'api.defaultProfileName', BT_SCAN_INTERVAL_MS: 'api.scanIntervalMs', BT_SCAN_BATCH_SIZE: 'api.scanBatchSize',
  BT_START_SCAN_LIMIT: 'api.startScanLimit', BT_EXTERNAL_IDLE_MS: 'api.externalIdleMs', BT_MISSING_EVENTS_GRACE_MS: 'api.missingEventsGraceMs',
  BT_FOLDER_RETRY_MS: 'api.folderRetryMs', BT_STREAM_POLL_MS: 'api.streamPollMs', BT_STREAM_RETRY_MS: 'api.streamRetryMs',
  BT_STREAM_LIFETIME_MS: 'api.streamLifetimeMs', BT_STREAM_HEARTBEAT_MS: 'api.streamHeartbeatMs', BT_EVENTS_PAGE_SIZE: 'api.eventsPageSize',
  BT_RUNS_FOLDER: 'api.runsFolder', BT_HANDOFF_FILE: 'api.handoffFile', BT_EVENTS_FILE: 'api.eventsFile', BT_LOCK_FILE: 'api.lockFile',
  BT_BACKLOG_FOLDER: 'api.backlogFolder', BT_TASK_FILE: 'api.taskFile', BT_LOG_FILE: 'api.logFile', BT_PROFILE_FILE: 'api.profileFile',
  BT_WEB_API_TIMEOUT_MS: 'web.apiTimeoutMs', BT_WEB_HEALTH_TIMEOUT_MS: 'web.healthTimeoutMs',
  BT_WEB_STREAM_CONNECT_TIMEOUT_MS: 'web.streamConnectTimeoutMs', BT_WEB_STREAM_LIFETIME_MS: 'web.streamLifetimeMs',
  BT_WEB_RECENT_DECISIONS: 'web.recentDecisions', BT_DB_COMMAND_TIMEOUT_MS: 'scripts.commandTimeoutMs',
  BT_DB_QUERY_TIMEOUT_MS: 'scripts.queryTimeoutMs', BT_BACKUP_FOLDER: 'scripts.backupFolder', BT_DB_SERVICE: 'scripts.databaseService',
};

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** Restart settings are read once at start; run-time settings are read again on every use. */
export type SettingScope = 'restart' | 'runtime';
export type SettingGroup = 'server' | 'database' | 'runs' | 'discovery' | 'live' | 'files' | 'helper';

interface SpecBase {
  label: string;
  /** Shown after the value: "ms", "bytes", "port". Empty for text values. */
  unit: string;
  /** Set only for the values that stay in the environment (Docker Compose reads them); the rest are in the file. */
  env?: string;
  scope: SettingScope;
  group: SettingGroup;
  /** Never shown or returned; the page shows only whether it is set. */
  secret?: boolean;
}

export type SettingSpec =
  | (SpecBase & { kind: 'integer'; default: number; min: number; max: number })
  /** A whole number or not set (null): when not set, something else decides (see the setting's label). */
  | (SpecBase & { kind: 'optionalInteger'; default: null; min: number; max: number })
  /** Free text; `required` values have no default and must be set in the environment. */
  | (SpecBase & { kind: 'text'; default: string; required?: boolean })
  | (SpecBase & { kind: 'choice'; default: string; choices: readonly string[] })
  /** An absolute path on this computer, or not set (null). */
  | (SpecBase & { kind: 'absolutePath'; default: null })
  /** A path inside a workspace, with forward or back slashes, never leaving it. */
  | (SpecBase & { kind: 'relativePath'; default: string })
  /** A single file or folder name. */
  | (SpecBase & { kind: 'fileName'; default: string })
  /** On or off: `true` or `false` (the text "true" or "false" from a form). */
  | (SpecBase & { kind: 'boolean'; default: boolean })
  /** An http or https address without user name, query or fragment; stored without a trailing slash. */
  | (SpecBase & { kind: 'url'; default: string });

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const KIB = 1024;
const MIB = 1024 * KIB;

export const SETTINGS = {
  apiPort: { kind: 'integer', label: 'API port', unit: 'port', scope: 'restart', group: 'server', default: 3001, min: 1, max: 65535 },
  logLevel: {
    kind: 'choice', label: 'API log level', unit: '', scope: 'restart', group: 'server', default: 'info',
    choices: ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'],
  },
  runtimeEntry: { kind: 'absolutePath', label: 'Agent runtime entry point (src/run-task.ts)', unit: '', scope: 'restart', group: 'runs', default: null },

  databasePort: { kind: 'integer', label: 'Database port', unit: 'port', env: 'POSTGRES_PORT', scope: 'restart', group: 'database', default: 5433, min: 1, max: 65535 },
  databaseUser: { kind: 'text', label: 'Database user', unit: '', env: 'POSTGRES_USER', scope: 'restart', group: 'database', default: '', required: true },
  databasePassword: { kind: 'text', label: 'Database password', unit: '', env: 'POSTGRES_PASSWORD', scope: 'restart', group: 'database', default: '', required: true, secret: true },
  databaseName: { kind: 'text', label: 'Database name', unit: '', env: 'POSTGRES_DB', scope: 'restart', group: 'database', default: '', required: true },
  databasePoolSize: { kind: 'integer', label: 'Database connections', unit: 'connections', scope: 'restart', group: 'database', default: 10, min: 1, max: 100 },
  databaseTimeoutMs: { kind: 'integer', label: 'Database connect and query timeout', unit: 'ms', scope: 'restart', group: 'database', default: 2 * SECOND, min: 100, max: MINUTE },

  agentProfile: { kind: 'absolutePath', label: 'Agent profile passed to the runtime', unit: '', scope: 'runtime', group: 'runs', default: null },
  /** Owner decision 2026-12-17: not set by default, so the agent profile's `quota_threshold` applies. */
  quotaThresholdPercent: { kind: 'optionalInteger', label: 'Usage threshold for switching provider', unit: '%', scope: 'runtime', group: 'runs', default: null, min: 1, max: 100 },
  runTimeoutSeconds: { kind: 'integer', label: 'Time limit per provider attempt', unit: 's', scope: 'runtime', group: 'runs', default: HOUR / SECOND, min: 1, max: 7 * 24 * HOUR / SECOND },
  launchGraceMs: { kind: 'integer', label: 'Time a started runtime has to record its process', unit: 'ms', scope: 'runtime', group: 'runs', default: MINUTE, min: SECOND, max: HOUR },
  pollIntervalMs: { kind: 'integer', label: 'Run events polling interval', unit: 'ms', scope: 'runtime', group: 'runs', default: 500, min: 100, max: MINUTE },
  eventChunksPerPoll: { kind: 'integer', label: 'Event chunks read per run per poll', unit: 'chunks', scope: 'runtime', group: 'runs', default: 4, min: 1, max: 100 },
  maxReadBytes: { kind: 'integer', label: 'Largest event chunk read at once', unit: 'bytes', scope: 'runtime', group: 'runs', default: MIB, min: KIB, max: 16 * MIB },
  logReadBytes: { kind: 'integer', label: 'Runtime log tail read for a failure reason', unit: 'bytes', scope: 'runtime', group: 'runs', default: 64 * KIB, min: KIB, max: MIB },
  logLineLimit: { kind: 'integer', label: 'Longest runtime log line in a failure reason', unit: 'characters', scope: 'runtime', group: 'runs', default: 500, min: 1, max: 20_000 },
  defaultProfileName: { kind: 'text', label: 'Profile name shown when no profile is set', unit: '', scope: 'runtime', group: 'runs', default: 'runtime default' },

  scanIntervalMs: { kind: 'integer', label: 'External run scan interval', unit: 'ms', scope: 'runtime', group: 'discovery', default: 5 * SECOND, min: 100, max: 5 * MINUTE },
  scanBatchSize: { kind: 'integer', label: 'New run folders read per scan, per runs folder', unit: 'folders', scope: 'runtime', group: 'discovery', default: 20, min: 1, max: 1000 },
  startScanLimit: { kind: 'integer', label: 'Newest unread run folders read before a run start', unit: 'folders', scope: 'runtime', group: 'discovery', default: 50, min: 1, max: 10_000 },
  externalIdleMs: { kind: 'integer', label: 'Silence before an external run without a live runner ends', unit: 'ms', scope: 'runtime', group: 'discovery', default: 15 * SECOND, min: SECOND, max: HOUR },
  missingEventsGraceMs: { kind: 'integer', label: 'Time a new run folder has to write its events file', unit: 'ms', scope: 'runtime', group: 'discovery', default: 15 * SECOND, min: SECOND, max: HOUR },
  folderRetryMs: { kind: 'integer', label: 'Wait before an unreadable run folder is read again', unit: 'ms', scope: 'runtime', group: 'discovery', default: MINUTE, min: SECOND, max: 24 * HOUR },

  streamPollMs: { kind: 'integer', label: 'Live view database polling interval', unit: 'ms', scope: 'runtime', group: 'live', default: 250, min: 50, max: MINUTE },
  streamRetryMs: { kind: 'integer', label: 'Live view reconnect delay', unit: 'ms', scope: 'runtime', group: 'live', default: SECOND, min: 100, max: MINUTE },
  streamLifetimeMs: { kind: 'integer', label: 'Live view connection lifetime before it reconnects', unit: 'ms', scope: 'runtime', group: 'live', default: MINUTE, min: SECOND, max: HOUR },
  streamHeartbeatMs: { kind: 'integer', label: 'Live view keep-alive interval', unit: 'ms', scope: 'runtime', group: 'live', default: 10 * SECOND, min: SECOND, max: 10 * MINUTE },
  eventsPageSize: { kind: 'integer', label: 'Run events per page', unit: 'events', scope: 'runtime', group: 'live', default: 500, min: 10, max: 10_000 },

  runsFolder: { kind: 'relativePath', label: 'Runs folder within the run workspace', unit: '', scope: 'runtime', group: 'files', default: 'docs/.agent-runs' },
  handoffFile: { kind: 'relativePath', label: 'Shared handoff file within the run workspace', unit: '', scope: 'runtime', group: 'files', default: 'docs/HANDOFF.md' },
  eventsFile: { kind: 'fileName', label: 'Events file in a run folder', unit: '', scope: 'runtime', group: 'files', default: 'events.jsonl' },
  lockFile: { kind: 'fileName', label: 'Runner lock file in the runs folder', unit: '', scope: 'runtime', group: 'files', default: 'runner.lock' },
  backlogFolder: { kind: 'fileName', label: 'Folder for the app\'s own run files in the runs folder', unit: '', scope: 'runtime', group: 'files', default: 'backlog' },
  taskFile: { kind: 'fileName', label: 'Task file written for an app run', unit: '', scope: 'runtime', group: 'files', default: 'task.md' },
  logFile: { kind: 'fileName', label: 'Runtime output file of an app run', unit: '', scope: 'runtime', group: 'files', default: 'runtime.log' },
  profileFile: { kind: 'fileName', label: 'Agent profile written for an app run', unit: '', scope: 'runtime', group: 'files', default: 'profile.json' },

  /**
   * Task 013, owner decision 2026-12-17: a local model served by Ollama writes run summaries and handoff drafts. Off
   * by default; the address must be on this computer unless `helperAllowRemote` is on (see `crossSettingProblems`).
   */
  helperEnabled: { kind: 'boolean', label: 'Local model helper for run summaries and handoff drafts', unit: '', scope: 'runtime', group: 'helper', default: false },
  helperUrl: { kind: 'url', label: 'Ollama address', unit: '', scope: 'runtime', group: 'helper', default: 'http://127.0.0.1:11434' },
  helperAllowRemote: { kind: 'boolean', label: 'Allow an Ollama address on another computer', unit: '', scope: 'runtime', group: 'helper', default: false },
  helperModel: { kind: 'text', label: 'Local model name (as in ollama list)', unit: '', scope: 'runtime', group: 'helper', default: 'qwen2.5-coder:7b' },
  helperTimeoutMs: { kind: 'integer', label: 'Time a local model request may take', unit: 'ms', scope: 'runtime', group: 'helper', default: 3 * MINUTE, min: SECOND, max: HOUR },
  helperContextTokens: { kind: 'integer', label: 'Local model context size (num_ctx)', unit: 'tokens', scope: 'runtime', group: 'helper', default: 4096, min: 512, max: 131_072 },
  helperMaxInputChars: { kind: 'integer', label: 'Longest input given to the local model', unit: 'characters', scope: 'runtime', group: 'helper', default: 8000, min: 500, max: 500_000 },
  helperMaxOutputTokens: { kind: 'integer', label: 'Longest local model answer (num_predict)', unit: 'tokens', scope: 'runtime', group: 'helper', default: 512, min: 16, max: 16_384 },
  helperRunEvents: { kind: 'integer', label: 'Last run events given to the local model', unit: 'events', scope: 'runtime', group: 'helper', default: 20, min: 0, max: 1000 },
} as const satisfies Record<string, SettingSpec>;

export type SettingKey = keyof typeof SETTINGS;
type ValueOf<S> = S extends { kind: 'integer' } ? number
  : S extends { kind: 'boolean' } ? boolean
  : S extends { kind: 'optionalInteger' } ? number | null
  : S extends { kind: 'absolutePath' } ? string | null
  : string;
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

/** Where a setting is set: `api.pollIntervalMs` in the configuration file, or its environment variable. */
export function settingPlace(key: SettingKey): string {
  return settingSpec(key).env ?? `${API_SECTION}.${key}`;
}

export const DEFAULT_SETTINGS = Object.fromEntries(SETTING_KEYS.map((key) => [key, SETTINGS[key].default])) as Settings;
export const DEFAULT_RUN_SETTINGS = Object.fromEntries(RUNTIME_SETTING_KEYS.map((key) => [key, SETTINGS[key].default])) as RunSettings;

/** A value that does not fit its setting; the message names the setting by its label. */
export class SettingValueError extends Error {
  override name = 'SettingValueError';
}

function wholeNumber(spec: SettingSpec & { min: number; max: number }, value: unknown, fromText: boolean): number {
  const text = typeof value === 'string' ? value.trim() : undefined;
  const number = fromText && text !== undefined && /^-?\d+$/.test(text) ? Number(text) : value;
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < spec.min || number > spec.max) {
    throw new SettingValueError(`${spec.label} must be a whole number from ${spec.min} to ${spec.max}${spec.unit === '' ? '' : ` (${spec.unit})`}`);
  }
  return number;
}

/**
 * Checks a value for a setting and returns it in its stored form (numbers as numbers, paths trimmed, an empty
 * optional value as null). `fromText` accepts the text form an environment variable or a form field has.
 */
export function checkSettingValue(key: SettingKey, value: unknown, fromText = false): Settings[SettingKey] {
  const spec = settingSpec(key);
  const text = typeof value === 'string' ? value.trim() : undefined;
  switch (spec.kind) {
    case 'boolean':
      if (typeof value === 'boolean') return value;
      if (fromText && (text === 'true' || text === 'false')) return text === 'true';
      throw new SettingValueError(`${spec.label} must be true or false`);
    case 'url': {
      const url = text === undefined || text === '' || text.includes('\0') ? undefined : URL.parse(text);
      if (url === null || url === undefined || !['http:', 'https:'].includes(url.protocol) || url.username !== '' || url.password !== '' ||
          url.search !== '' || url.hash !== '') {
        throw new SettingValueError(`${spec.label} must be an http or https address without a user name, query or fragment`);
      }
      return url.href.replace(/\/+$/, '');
    }
    case 'integer':
      return wholeNumber(spec, value, fromText);
    case 'optionalInteger':
      if (value === null || text === '') return null;
      return wholeNumber(spec, value, fromText);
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

/** Whether an address points at this computer: `localhost`, 127.0.0.0/8 or `[::1]`. */
export function isLoopbackUrl(address: string): boolean {
  const url = URL.parse(address);
  if (url === null) return false;
  const host = url.hostname.toLowerCase();
  return host === 'localhost' || host === '[::1]' || /^127(\.\d{1,3}){3}$/.test(host);
}

/** A rule between settings that a value breaks: the setting to change and why. */
export interface CrossSettingProblem {
  key: SettingKey;
  message: string;
}

/**
 * Rules between settings, checked on the values in effect (`values` over the defaults): the local model's address
 * must be on this computer unless the owner allowed another one (task 013).
 */
export function crossSettingProblems(values: Partial<Settings>): CrossSettingProblem[] {
  const url = values.helperUrl ?? SETTINGS.helperUrl.default;
  const allowRemote = values.helperAllowRemote ?? SETTINGS.helperAllowRemote.default;
  if (isLoopbackUrl(url) || allowRemote) return [];
  return [{
    key: 'helperUrl',
    message: `${SETTINGS.helperUrl.label} must be on this computer (localhost, 127.0.0.1 or [::1]) unless ${API_SECTION}.helperAllowRemote is true`,
  }];
}

export type SettingSource = 'default' | 'file' | 'environment';

/** What was set at start: every value, and where it came from. */
export interface StartSettings {
  values: Settings;
  sources: Record<SettingKey, SettingSource>;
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
  /** The configuration file the settings came from; run-time settings are read from it again when it changes. */
  configFile: string;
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

/** The configuration file: `BT_CONFIG_FILE` (relative to the repository root), or `backlog.config.json` there. */
export function configFilePath(env: NodeJS.ProcessEnv, start: string = process.cwd()): string {
  const root = findWorkspaceRoot(start) ?? start;
  const chosen = env[CONFIG_FILE_VARIABLE]?.trim();
  return resolve(root, chosen === undefined || chosen === '' ? CONFIG_FILE_NAME : chosen);
}

/** The parsed configuration file: an object with the sections. A missing file is empty: every value is its default. */
export type ConfigRoot = Record<string, unknown>;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Reads and parses the configuration file. A file that is not a JSON object, or names an unknown section, is refused. */
export function readConfigFile(path: string): ConfigRoot {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new ConfigError(`${path} cannot be read: ${(error as Error).message}`);
  }
  let root: unknown;
  try {
    root = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new ConfigError(`${path} is not valid JSON: ${(error as Error).message}`);
  }
  if (!isObject(root)) throw new ConfigError(`${path} must hold a JSON object with the sections ${CONFIG_SECTIONS.join(', ')}`);
  const unknown = Object.keys(root).filter((name) => name !== CONFIG_NOTE && !(CONFIG_SECTIONS as readonly string[]).includes(name));
  if (unknown.length > 0) throw new ConfigError(`${path}: ${unknown.join(', ')} is not a section (sections: ${CONFIG_SECTIONS.join(', ')})`);
  return root;
}

/**
 * One entry of a section is the value itself, or `{ "value": ..., "about": "..." }` as the example file writes it.
 * null means the default.
 */
export function entryValue(entry: unknown): unknown {
  return isObject(entry) && Object.hasOwn(entry, 'value') ? entry['value'] : entry;
}

/** The API's settings in the file: checked values of the keys it sets, and every problem, naming `api.key`. */
export function fileSettings(root: ConfigRoot): { values: Partial<Settings>; problems: string[] } {
  const section = root[API_SECTION] ?? {};
  if (!isObject(section)) return { values: {}, problems: [`${API_SECTION} must be an object of settings`] };
  const values: Partial<Record<SettingKey, unknown>> = {};
  const problems: string[] = [];
  for (const [key, entry] of Object.entries(section)) {
    if (!isSettingKey(key) || settingSpec(key).env !== undefined) {
      problems.push(`${API_SECTION}.${key} is not a setting of the file${isSettingKey(key) ? ` (set ${settingSpec(key).env} in .env)` : ''}`);
      continue;
    }
    const value = entryValue(entry);
    if (value === null || value === undefined) continue;
    try {
      values[key] = checkSettingValue(key, value);
    } catch (error) {
      problems.push(`${API_SECTION}.${key}: ${(error as Error).message}`);
    }
  }
  if (problems.length === 0) {
    for (const problem of crossSettingProblems(values as Partial<Settings>)) problems.push(`${API_SECTION}.${problem.key}: ${problem.message}`);
  }
  return { values: values as Partial<Settings>, problems };
}

/**
 * Reads every setting: the database values from the environment, the rest from the configuration file. A missing
 * required variable or an invalid value stops the start, naming the variable or `api.key`; values are never
 * printed, so a password cannot leak into a log.
 */
export function readStartSettings(env: NodeJS.ProcessEnv, root: ConfigRoot, file = CONFIG_FILE_NAME): StartSettings {
  const fromFile = fileSettings(root);
  const values = { ...DEFAULT_SETTINGS, ...fromFile.values } as Record<SettingKey, unknown>;
  const sources = Object.fromEntries(SETTING_KEYS.map((key) => [key, Object.hasOwn(fromFile.values, key) ? 'file' : 'default'])) as StartSettings['sources'];
  const missing: string[] = [];
  const invalid: string[] = [];
  for (const key of SETTING_KEYS) {
    const spec = settingSpec(key);
    if (spec.env === undefined) continue;
    const raw = env[spec.env];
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
  const moved = Object.keys(MOVED_VARIABLES).filter((name) => (env[name] ?? '').trim() !== '');
  if (moved.length > 0) {
    throw new ConfigError(`Settings are now in ${file}, not in .env: ${moved.map((name) => `move ${name} to ${MOVED_VARIABLES[name]}`).join(', ')} (see docs/settings.md)`);
  }
  if (missing.length > 0) throw new ConfigError(`Missing environment variables: ${missing.join(', ')} (see .env.example)`);
  if (invalid.length > 0) throw new ConfigError(`Invalid environment variables (see docs/settings.md): ${invalid.join('; ')}`);
  if (fromFile.problems.length > 0) throw new ConfigError(`Invalid settings in ${file} (see docs/settings.md): ${fromFile.problems.join('; ')}`);
  return { values: values as Settings, sources };
}

/** Reads the API configuration. Error messages name the variables and settings but never print their values. */
export function readApiConfig(env: NodeJS.ProcessEnv, root: ConfigRoot, configFile: string): ApiConfig {
  const settings = readStartSettings(env, root, configFile);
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
    configFile,
    settings,
  };
}

/** Loads `.env` and the configuration file found from `start`, and reads the API configuration (start-up and CLIs). */
export function loadApiConfig(start: string): ApiConfig {
  loadRootEnv(start);
  const file = configFilePath(process.env, start);
  return readApiConfig(process.env, readConfigFile(file), file);
}

/** The run-time part of a full set of values. */
export function runSettingsOf(values: Settings): RunSettings {
  return Object.fromEntries(RUNTIME_SETTING_KEYS.map((key) => [key, values[key]])) as RunSettings;
}
