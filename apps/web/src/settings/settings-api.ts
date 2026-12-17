import { callApi } from '../api/backlog-api';

/** A setting as `GET /settings` returns it (apps/api/src/settings/settings.repository.ts). */
export interface ApiSetting {
  key: string;
  label: string;
  unit: string;
  group: string;
  scope: 'restart' | 'runtime';
  kind: 'integer' | 'optionalInteger' | 'text' | 'choice' | 'absolutePath' | 'relativePath' | 'fileName' | 'boolean' | 'url';
  /** The environment variable, for the database values that stay in `.env`; null for the file's settings. */
  env: string | null;
  /** Where to change it: `api.pollIntervalMs` in the configuration file, or the variable. */
  place: string;
  min: number | null;
  max: number | null;
  choices: string[] | null;
  secret: boolean;
  isSet: boolean;
  value: string | number | boolean | null;
  default: string | number | boolean | null;
  source: 'default' | 'file' | 'environment';
  /** A restart setting whose value in the file applies after a restart. */
  pending: { value: string | number | boolean | null } | null;
  /** The last change made on the settings page, while the file still holds that value. */
  changedAt: string | null;
  changedBy: string | null;
  /** Only for the usage threshold: what applies while it is not set. */
  fallback: { value: number | null; from: 'profile' | 'runtime'; error: string | null } | null;
}

/** `GET /settings`: the configuration file and every setting. */
export interface ApiSettings {
  file: { path: string; exists: boolean; error: string | null };
  settings: ApiSetting[];
}

export const listSettings = () => callApi<ApiSettings>('GET', '/settings');
/** Saves one run-time setting into the configuration file; null goes back to its default. */
export const saveSetting = (key: string, value: string | null) => callApi<ApiSettings>('PATCH', '/settings', { values: { [key]: value } });

/** The run-time setting `key` from a settings list, when it is a number. */
export function numberSetting(settings: readonly ApiSetting[], key: string): number | undefined {
  const value = settings.find((setting) => setting.key === key)?.value;
  return typeof value === 'number' ? value : undefined;
}
