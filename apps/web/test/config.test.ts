import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { apiBaseUrl, listWebSettings, WEB_SETTING_KEYS, WEB_SETTINGS, WebConfigError, webSettings } from '../src/config';

describe('web settings', () => {
  it('uses the defaults and names where each value came from', () => {
    expect(webSettings({})).toEqual({ apiPort: 3001, apiTimeoutMs: 5000, healthTimeoutMs: 2000, streamConnectTimeoutMs: 5000, streamLifetimeMs: 65000, recentDecisions: 20 });
    const views = listWebSettings({ BT_WEB_API_TIMEOUT_MS: ' 8000 ' });
    expect(views.find((view) => view.key === 'apiTimeoutMs')).toMatchObject({ value: 8000, default: 5000, source: 'environment', env: 'BT_WEB_API_TIMEOUT_MS' });
    expect(views.find((view) => view.key === 'apiPort')).toMatchObject({ value: 3001, source: 'default' });
    expect(apiBaseUrl({ API_PORT: '4100' })).toBe('http://127.0.0.1:4100');
  });

  it.each([['API_PORT', '0'], ['BT_WEB_API_TIMEOUT_MS', '1.5'], ['BT_WEB_STREAM_LIFETIME_MS', 'soon'], ['BT_WEB_HEALTH_TIMEOUT_MS', '99']])(
    'refuses %s=%s naming the variable', (name, value) => {
      expect(() => webSettings({ [name]: value })).toThrow(WebConfigError);
      expect(() => webSettings({ [name]: value })).toThrow(name);
    },
  );

  it('is documented in docs/settings.md with every default', () => {
    const doc = readFileSync(join(__dirname, '../../../docs/settings.md'), 'utf8');
    for (const key of WEB_SETTING_KEYS) {
      expect(doc).toMatch(new RegExp(`\\| \`${WEB_SETTINGS[key].env}\` \\|[^\\n]*\\| \`${WEB_SETTINGS[key].default}\` \\|`));
    }
  });
});
