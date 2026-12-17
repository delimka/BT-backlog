import { callApi } from '../api/backlog-api';

/** A setting as `GET /settings` returns it (apps/api/src/settings/settings.repository.ts). */
export interface ApiSetting {
  key: string;
  label: string;
  unit: string;
  group: string;
  scope: 'restart' | 'runtime';
  kind: 'integer' | 'text' | 'choice' | 'absolutePath' | 'relativePath' | 'fileName';
  env: string;
  min: number | null;
  max: number | null;
  choices: string[] | null;
  secret: boolean;
  isSet: boolean;
  value: string | number | null;
  default: string | number | null;
  source: 'default' | 'environment' | 'database';
  changedAt: string | null;
  changedBy: string | null;
}

export const listSettings = () => callApi<ApiSetting[]>('GET', '/settings');
/** Saves one run-time setting; null goes back to its start value. */
export const saveSetting = (key: string, value: string | null) => callApi<ApiSetting[]>('PATCH', '/settings', { values: { [key]: value } });

/** The run-time setting `key` from a settings list, when it is a number. */
export function numberSetting(settings: readonly ApiSetting[], key: string): number | undefined {
  const value = settings.find((setting) => setting.key === key)?.value;
  return typeof value === 'number' ? value : undefined;
}
