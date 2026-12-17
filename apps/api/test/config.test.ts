import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checkSettingValue,
  ConfigError,
  DEFAULT_SETTINGS,
  readApiConfig,
  readStartSettings,
  SETTING_KEYS,
  SETTINGS,
  SettingValueError,
} from '../src/config';

const complete = {
  POSTGRES_USER: 'backlog',
  POSTGRES_PASSWORD: 'example-password',
  POSTGRES_DB: 'backlog',
};

describe('readApiConfig', () => {
  it('uses the defaults and connects to the database on the loopback address', () => {
    const config = readApiConfig(complete);
    expect(config).toMatchObject({
      port: 3001,
      logLevel: 'info',
      runtimeEntry: null,
      database: { host: '127.0.0.1', port: 5433, user: 'backlog', password: 'example-password', database: 'backlog', poolSize: 10, timeoutMs: 2000 },
    });
    expect(config.settings.values).toEqual({ ...DEFAULT_SETTINGS, databaseUser: 'backlog', databasePassword: 'example-password', databaseName: 'backlog' });
    expect(config.settings.sources.pollIntervalMs).toBe('default');
    expect(config.settings.sources.databaseUser).toBe('environment');
  });

  it('reads overrides from the environment, run-time settings included', () => {
    const config = readApiConfig({
      ...complete,
      API_PORT: '4100',
      POSTGRES_PORT: '6543',
      BT_RUNTIME_ENTRY: ' C:/dev/runtime/src/run-task.ts ',
      BT_AGENT_PROFILE: 'C:/dev/agent-config/developer.json',
      BT_RUN_TIMEOUT_SECONDS: '600',
      BT_QUOTA_THRESHOLD_PERCENT: '90',
      BT_RUNS_FOLDER: 'runs\\here',
      BT_LOG_LEVEL: 'warn',
    });
    expect(config.port).toBe(4100);
    expect(config.database.port).toBe(6543);
    expect(config.logLevel).toBe('warn');
    expect(config.runtimeEntry).toBe('C:/dev/runtime/src/run-task.ts');
    expect(config.settings.values).toMatchObject({
      agentProfile: 'C:/dev/agent-config/developer.json', runTimeoutSeconds: 600, quotaThresholdPercent: 90, runsFolder: 'runs\\here',
    });
    expect(config.settings.sources.runTimeoutSeconds).toBe('environment');
  });

  it('names every missing variable without printing values', () => {
    const read = () => readApiConfig({ POSTGRES_PASSWORD: 'secret-value' });
    expect(read).toThrow(ConfigError);
    expect(read).toThrow('Missing environment variables: POSTGRES_USER, POSTGRES_DB');
    expect(read).not.toThrow(/secret-value/);
  });

  it('treats blank values as missing', () => {
    expect(() => readApiConfig({ ...complete, POSTGRES_DB: '  ' })).toThrow('POSTGRES_DB');
  });

  it.each([
    ['API_PORT', 'abc'], ['API_PORT', '70000'], ['API_PORT', '-1'], ['API_PORT', '3.5'],
    ['BT_RUN_TIMEOUT_SECONDS', '0'], ['BT_QUOTA_THRESHOLD_PERCENT', '101'], ['BT_RUN_POLL_INTERVAL_MS', '10'],
    ['BT_LOG_LEVEL', 'loud'], ['BT_AGENT_PROFILE', 'relative/profile.json'], ['BT_RUNS_FOLDER', '../outside'],
    ['BT_EVENTS_FILE', 'a/b.jsonl'], ['BT_HANDOFF_FILE', 'C:/x.md'],
  ])('stops the start on %s=%s with the variable name', (name, value) => {
    expect(() => readApiConfig({ ...complete, [name]: value })).toThrow(ConfigError);
    expect(() => readApiConfig({ ...complete, [name]: value })).toThrow(`${name}: `);
  });

  it('lists every invalid variable at once', () => {
    expect(() => readStartSettings({ ...complete, API_PORT: 'x', BT_SCAN_BATCH_SIZE: '0' })).toThrow(/API_PORT: .*; BT_SCAN_BATCH_SIZE: /);
  });
});

describe('settings catalogue', () => {
  it('gives every setting a unique environment variable and a default within its bounds', () => {
    const variables = SETTING_KEYS.map((key) => SETTINGS[key].env);
    expect(new Set(variables).size).toBe(variables.length);
    for (const key of SETTING_KEYS) {
      const spec = SETTINGS[key];
      if (spec.kind === 'text' && 'required' in spec) continue;
      expect(checkSettingValue(key, spec.default), key).toEqual(spec.default);
    }
  });

  it('accepts numbers from text only for whole numbers and clears an optional path with empty text', () => {
    expect(checkSettingValue('pollIntervalMs', '750', true)).toBe(750);
    expect(() => checkSettingValue('pollIntervalMs', '750')).toThrow(SettingValueError);
    expect(() => checkSettingValue('pollIntervalMs', '7.5e2', true)).toThrow('Run events polling interval must be a whole number from 100 to 60000 (ms)');
    expect(checkSettingValue('agentProfile', '')).toBeNull();
    expect(checkSettingValue('agentProfile', '/home/me/profile.json')).toBe('/home/me/profile.json');
  });

  it('is documented: docs/settings.md lists every variable with its default', () => {
    const doc = readFileSync(join(__dirname, '../../../docs/settings.md'), 'utf8');
    for (const key of SETTING_KEYS) {
      const spec = SETTINGS[key];
      expect(doc, spec.env).toContain(`| \`${spec.env}\` |`);
      const shown = spec.default === null || spec.default === '' ? 'not set' : `\`${String(spec.default)}\``;
      expect(doc, `${spec.env} default`).toMatch(new RegExp(`\\| \`${spec.env}\` \\|[^\\n]*\\| ${shown.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\|`));
    }
  });
});
