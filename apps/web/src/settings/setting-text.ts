import type { ApiSetting } from './settings-api';

/** Settings as text, for the server-rendered tables and the client-side forms alike. */
export function shownValue(setting: Pick<ApiSetting, 'value' | 'unit'>): string {
  if (setting.value === null || setting.value === '') return 'Not set';
  if (typeof setting.value === 'boolean') return setting.value ? 'On' : 'Off';
  return setting.unit === '' ? String(setting.value) : `${String(setting.value)} ${setting.unit}`;
}

/** Where the value in effect comes from, in words. */
export function sourceText(setting: Pick<ApiSetting, 'source' | 'env'>): string {
  if (setting.source === 'environment') return `set by ${setting.env ?? 'the environment'}`;
  return setting.source === 'file' ? 'set in the file' : 'default';
}

/** What applies while the usage threshold is not set (owner decision 2026-12-17). */
export function fallbackText(fallback: NonNullable<ApiSetting['fallback']>): string {
  if (fallback.error !== null) return `The agent profile cannot be read, so runs cannot start: ${fallback.error}`;
  if (fallback.from === 'profile' && fallback.value !== null) return `The agent profile's threshold applies: ${fallback.value}%.`;
  return 'The runtime\'s default threshold applies.';
}
