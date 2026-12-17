import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { apiBaseUrl, configFilePath, listWebSettings, readConfigFile, WEB_SETTING_KEYS, WEB_SETTINGS, WebConfigError, webSettingPlace, webSettings } from '../src/config';

const folder = mkdtempSync(join(tmpdir(), 'backlog-web-config-test-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
const root = join(__dirname, '..', '..', '..');

describe('web settings', () => {
  it('uses the defaults and names where each value came from', () => {
    expect(webSettings({})).toEqual({ apiPort: 3001, apiTimeoutMs: 5000, healthTimeoutMs: 2000, streamConnectTimeoutMs: 5000, streamLifetimeMs: 65000, recentDecisions: 20, helperPollMs: 1000 });
    const views = listWebSettings({ web: { apiTimeoutMs: 8000, healthTimeoutMs: { value: null, about: 'default' } } });
    expect(views.find((view) => view.key === 'apiTimeoutMs')).toMatchObject({ value: 8000, default: 5000, source: 'file', place: 'web.apiTimeoutMs' });
    expect(views.find((view) => view.key === 'healthTimeoutMs')).toMatchObject({ value: 2000, source: 'default' });
    expect(views.find((view) => view.key === 'apiPort')).toMatchObject({ value: 3001, source: 'default', place: 'api.apiPort' });
    expect(apiBaseUrl({ api: { apiPort: { value: 4100, about: 'API port' } } })).toBe('http://127.0.0.1:4100');
  });

  it.each([
    [{ api: { apiPort: 0 } }, 'api.apiPort'],
    [{ web: { apiTimeoutMs: 1.5 } }, 'web.apiTimeoutMs'],
    [{ web: { streamLifetimeMs: 'soon' } }, 'web.streamLifetimeMs'],
    [{ web: { healthTimeoutMs: 99 } }, 'web.healthTimeoutMs'],
    [{ web: { apiPort: 3001 } }, 'web.apiPort is not a setting of the web app'],
    [{ web: { apiTimeoutMS: 3001 } }, 'web.apiTimeoutMS is not a setting of the web app'],
    [{ webb: {} }, 'webb is not a section'],
  ])('refuses %j naming the setting', (config, name) => {
    expect(() => webSettings(config)).toThrow(WebConfigError);
    expect(() => webSettings(config)).toThrow(name);
  });

  it('reads backlog.config.json at the repository root, or the file BT_CONFIG_FILE names, and again after it changes', () => {
    expect(configFilePath({}, __dirname)).toBe(join(root, 'backlog.config.json'));
    expect(configFilePath({ BT_CONFIG_FILE: 'apps/x.json' }, __dirname)).toBe(join(root, 'apps', 'x.json'));
    const file = join(folder, 'backlog.config.json');
    expect(readConfigFile(file)).toEqual({});
    writeFileSync(file, JSON.stringify({ web: { recentDecisions: 5 } }));
    expect(webSettings(readConfigFile(file)).recentDecisions).toBe(5);
    writeFileSync(file, JSON.stringify({ web: { recentDecisions: 50 } }));
    utimesSync(file, new Date(), new Date(Date.now() + 5000));
    expect(webSettings(readConfigFile(file)).recentDecisions).toBe(50);
    writeFileSync(file, '{ not json');
    expect(() => readConfigFile(file)).toThrow('is not valid JSON');
  });

  it('is listed in backlog.config.example.json and docs/settings.md with every default', () => {
    const example = JSON.parse(readFileSync(join(root, 'backlog.config.example.json'), 'utf8')) as Record<string, Record<string, { value: unknown; about: string }>>;
    const doc = readFileSync(join(root, 'docs', 'settings.md'), 'utf8');
    for (const key of WEB_SETTING_KEYS) {
      const { section, default: value } = WEB_SETTINGS[key];
      expect(example[section]?.[key]?.value, key).toBe(value);
      expect(doc).toMatch(new RegExp(`\\| \`${webSettingPlace(key)}\` \\|[^\\n]*\\| \`${value}\` \\|`));
    }
    expect(Object.keys(example['web']!).sort()).toEqual(WEB_SETTING_KEYS.filter((key) => WEB_SETTINGS[key].section === 'web').sort());
    expect(() => webSettings(example)).not.toThrow();
  });
});
