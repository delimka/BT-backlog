import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/**
 * The web app's one configuration module (task 012): every tunable value of the web server with its default and
 * bounds. The values live in the app's one configuration file, `backlog.config.json` at the repository root: the
 * web server's own in its `web` section, and the API's port in `api.apiPort`, the same value the API listens on.
 * The file is read again whenever it changes, so an edit applies at the next use. No other module reads the file
 * or holds these values; they stay on the server and are never sent to the browser. `docs/settings.md` lists them.
 */

/** Not a setting: the API listens on the loopback interface only (see apps/api/src/config.ts). */
const API_HOST = '127.0.0.1';

/** The configuration file at the repository root, and the variable that points elsewhere (tests, a second copy). */
export const CONFIG_FILE_NAME = 'backlog.config.json';
export const CONFIG_FILE_VARIABLE = 'BT_CONFIG_FILE';
/** The file that marks the repository root. */
const WORKSPACE_MARKER = 'pnpm-workspace.yaml';
const SECTIONS = ['api', 'web', 'scripts'];
const NOTE = 'about';
const WEB_SECTION = 'web';
const API_SECTION = 'api';

export class WebConfigError extends Error {
  override name = 'WebConfigError';
}

interface WebSettingSpec {
  label: string;
  unit: string;
  /** The file's section that holds it: the web server's own, or the API's port. */
  section: typeof WEB_SECTION | typeof API_SECTION;
  default: number;
  min: number;
  max: number;
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

export const WEB_SETTINGS = {
  apiPort: { label: 'API port the web app calls', unit: 'port', section: API_SECTION, default: 3001, min: 1, max: 65535 },
  apiTimeoutMs: { label: 'Time an API call may take', unit: 'ms', section: WEB_SECTION, default: 5 * SECOND, min: 100, max: 2 * MINUTE },
  healthTimeoutMs: { label: 'Time the API health check may take', unit: 'ms', section: WEB_SECTION, default: 2 * SECOND, min: 100, max: MINUTE },
  streamConnectTimeoutMs: { label: 'Time to open the live view stream', unit: 'ms', section: WEB_SECTION, default: 5 * SECOND, min: 100, max: MINUTE },
  streamLifetimeMs: { label: 'Longest live view proxy connection', unit: 'ms', section: WEB_SECTION, default: 65 * SECOND, min: SECOND, max: HOUR },
  recentDecisions: { label: 'Decided approvals shown on the approvals page', unit: 'requests', section: WEB_SECTION, default: 20, min: 1, max: 1000 },
  helperPollMs: { label: 'How often a page asks for the local model\'s progress', unit: 'ms', section: WEB_SECTION, default: SECOND, min: 100, max: MINUTE },
} as const satisfies Record<string, WebSettingSpec>;

export type WebSettingKey = keyof typeof WEB_SETTINGS;
export type WebSettings = Record<WebSettingKey, number>;
/** The parsed configuration file. Tests pass one; the app reads the file. */
export type WebConfigRoot = Record<string, unknown>;

export const WEB_SETTING_KEYS = Object.keys(WEB_SETTINGS) as WebSettingKey[];

/** Where a web setting is set in the configuration file: `web.apiTimeoutMs`, or `api.apiPort`. */
export const webSettingPlace = (key: WebSettingKey) => `${WEB_SETTINGS[key].section}.${key}`;

/** A web setting as the settings page shows it, in the same shape as the API's. */
export interface WebSettingView {
  key: WebSettingKey;
  label: string;
  unit: string;
  place: string;
  min: number;
  max: number;
  value: number;
  default: number;
  source: 'default' | 'file';
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The repository root: the nearest folder up from `start` with the workspace file. */
function workspaceRoot(start: string): string {
  for (let folder = resolve(start); ; folder = dirname(folder)) {
    if (existsSync(join(folder, WORKSPACE_MARKER))) return folder;
    if (dirname(folder) === folder) return resolve(start);
  }
}

/** The configuration file: `BT_CONFIG_FILE` (relative to the repository root), or `backlog.config.json` there. */
export function configFilePath(env: Record<string, string | undefined> = process.env, start: string = process.cwd()): string {
  const chosen = env[CONFIG_FILE_VARIABLE]?.trim();
  return resolve(workspaceRoot(start), chosen === undefined || chosen === '' ? CONFIG_FILE_NAME : chosen);
}

let cached: { path: string; stamp: string; root: WebConfigRoot } | undefined;

/** Reads the configuration file; a missing file is empty. Read again only when its time or size changed. */
export function readConfigFile(path: string = configFilePath()): WebConfigRoot {
  let stamp: string;
  try {
    const stats = statSync(path);
    stamp = `${stats.mtimeMs}:${stats.size}`;
  } catch {
    return {};
  }
  if (cached?.path === path && cached.stamp === stamp) return cached.root;
  let root: unknown;
  try {
    root = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new WebConfigError(`${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isObject(root)) throw new WebConfigError(`${path} must hold a JSON object with the sections ${SECTIONS.join(', ')}`);
  cached = { path, stamp, root };
  return root;
}

/** One entry is the value itself, or `{ "value": ..., "about": "..." }` as the example file writes it; null is the default. */
const entryValue = (entry: unknown) => (isObject(entry) && Object.hasOwn(entry, 'value') ? entry['value'] : entry);

function read(root: WebConfigRoot): { values: WebSettings; views: WebSettingView[] } {
  const problems: string[] = [];
  const unknownSections = Object.keys(root).filter((name) => name !== NOTE && !SECTIONS.includes(name));
  if (unknownSections.length > 0) problems.push(`${unknownSections.join(', ')} is not a section (sections: ${SECTIONS.join(', ')})`);
  const web = root[WEB_SECTION] ?? {};
  if (!isObject(web)) problems.push(`${WEB_SECTION} must be an object of settings`);
  else {
    for (const key of Object.keys(web)) {
      if (!Object.hasOwn(WEB_SETTINGS, key) || WEB_SETTINGS[key as WebSettingKey].section !== WEB_SECTION) problems.push(`${WEB_SECTION}.${key} is not a setting of the web app`);
    }
  }
  const views = WEB_SETTING_KEYS.map((key): WebSettingView => {
    const spec: WebSettingSpec = WEB_SETTINGS[key];
    const section = root[spec.section];
    const raw = isObject(section) ? entryValue(section[key]) : undefined;
    let value = spec.default;
    let source: WebSettingView['source'] = 'default';
    if (raw !== undefined && raw !== null) {
      if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < spec.min || raw > spec.max) {
        problems.push(`${webSettingPlace(key)} must be a whole number from ${spec.min} to ${spec.max} (${spec.unit})`);
      } else {
        value = raw;
        source = 'file';
      }
    }
    return { key, label: spec.label, unit: spec.unit, place: webSettingPlace(key), min: spec.min, max: spec.max, value, default: spec.default, source };
  });
  if (problems.length > 0) throw new WebConfigError(`Invalid settings in ${CONFIG_FILE_NAME} (see docs/settings.md): ${problems.join('; ')}`);
  return { values: Object.fromEntries(views.map((view) => [view.key, view.value])) as WebSettings, views };
}

/** The web settings from `root` (the configuration file by default). Throws `WebConfigError` naming the setting. */
export function webSettings(root: WebConfigRoot = readConfigFile()): WebSettings {
  return read(root).values;
}

/** Every web setting with its value, default and source, for the settings page. */
export function listWebSettings(root: WebConfigRoot = readConfigFile()): WebSettingView[] {
  return read(root).views;
}

/** The API's base URL: the loopback interface and the configured port. */
export function apiBaseUrl(root?: WebConfigRoot): string {
  return `http://${API_HOST}:${webSettings(root).apiPort}`;
}
