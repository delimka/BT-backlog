/**
 * The web app's one configuration module (task 012): every tunable value of the web server with its default,
 * bounds and environment variable. No other module reads `process.env` or holds these values. The values are
 * read on the server only and never sent to the browser; `next.config.ts` checks them when the server starts.
 * `docs/settings.md` lists them.
 */

/** Not a setting: the API listens on the loopback interface only (see apps/api/src/config.ts). */
const API_HOST = '127.0.0.1';

export class WebConfigError extends Error {
  override name = 'WebConfigError';
}

interface WebSettingSpec {
  label: string;
  unit: string;
  env: string;
  default: number;
  min: number;
  max: number;
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

export const WEB_SETTINGS = {
  apiPort: { label: 'API port the web app calls', unit: 'port', env: 'API_PORT', default: 3001, min: 1, max: 65535 },
  apiTimeoutMs: { label: 'Time an API call may take', unit: 'ms', env: 'BT_WEB_API_TIMEOUT_MS', default: 5 * SECOND, min: 100, max: 2 * MINUTE },
  healthTimeoutMs: { label: 'Time the API health check may take', unit: 'ms', env: 'BT_WEB_HEALTH_TIMEOUT_MS', default: 2 * SECOND, min: 100, max: MINUTE },
  streamConnectTimeoutMs: { label: 'Time to open the live view stream', unit: 'ms', env: 'BT_WEB_STREAM_CONNECT_TIMEOUT_MS', default: 5 * SECOND, min: 100, max: MINUTE },
  streamLifetimeMs: { label: 'Longest live view proxy connection', unit: 'ms', env: 'BT_WEB_STREAM_LIFETIME_MS', default: 65 * SECOND, min: SECOND, max: HOUR },
  recentDecisions: { label: 'Decided approvals shown on the approvals page', unit: 'requests', env: 'BT_WEB_RECENT_DECISIONS', default: 20, min: 1, max: 1000 },
} as const satisfies Record<string, WebSettingSpec>;

export type WebSettingKey = keyof typeof WEB_SETTINGS;
export type WebSettings = Record<WebSettingKey, number>;
export type WebEnv = Record<string, string | undefined>;

export const WEB_SETTING_KEYS = Object.keys(WEB_SETTINGS) as WebSettingKey[];

/** A web setting as the settings page shows it, in the same shape as the API's. */
export interface WebSettingView {
  key: WebSettingKey;
  label: string;
  unit: string;
  env: string;
  min: number;
  max: number;
  value: number;
  default: number;
  source: 'default' | 'environment';
}

function read(env: WebEnv): { values: WebSettings; views: WebSettingView[] } {
  const invalid: string[] = [];
  const views = WEB_SETTING_KEYS.map((key): WebSettingView => {
    const spec: WebSettingSpec = WEB_SETTINGS[key];
    const raw = env[spec.env]?.trim();
    let value = spec.default;
    let source: WebSettingView['source'] = 'default';
    if (raw !== undefined && raw !== '') {
      const number = /^-?\d+$/.test(raw) ? Number(raw) : Number.NaN;
      if (!Number.isSafeInteger(number) || number < spec.min || number > spec.max) {
        invalid.push(`${spec.env} must be a whole number from ${spec.min} to ${spec.max} (${spec.unit})`);
      } else {
        value = number;
        source = 'environment';
      }
    }
    return { key, label: spec.label, unit: spec.unit, env: spec.env, min: spec.min, max: spec.max, value, default: spec.default, source };
  });
  if (invalid.length > 0) throw new WebConfigError(invalid.join('; '));
  return { values: Object.fromEntries(views.map((view) => [view.key, view.value])) as WebSettings, views };
}

/** The web settings from `env` (the server's environment by default). Throws `WebConfigError` naming the variable. */
export function webSettings(env: WebEnv = process.env): WebSettings {
  return read(env).values;
}

/** Every web setting with its value, default and source, for the settings page. */
export function listWebSettings(env: WebEnv = process.env): WebSettingView[] {
  return read(env).views;
}

/** The API's base URL: the loopback interface and the configured port. */
export function apiBaseUrl(env: WebEnv = process.env): string {
  return `http://${API_HOST}:${webSettings(env).apiPort}`;
}
