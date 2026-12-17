import type { ApiSetting } from './settings-api';

/** Settings as text, for the server-rendered tables and the client-side forms alike. */
const SOURCE = { database: 'saved in the app', environment: 'set by', default: 'default' } as const;

export function shownValue(setting: Pick<ApiSetting, 'value' | 'unit'>): string {
  if (setting.value === null || setting.value === '') return 'Not set';
  return setting.unit === '' ? String(setting.value) : `${String(setting.value)} ${setting.unit}`;
}

/** Where the value in effect comes from, in words. */
export function sourceText(setting: Pick<ApiSetting, 'source' | 'env'>): string {
  return setting.source === 'environment' ? `${SOURCE.environment} ${setting.env}` : SOURCE[setting.source];
}
