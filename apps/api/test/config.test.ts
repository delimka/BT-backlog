import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  checkSettingValue,
  CONFIG_FILE_NAME,
  ConfigError,
  configFilePath,
  DEFAULT_SETTINGS,
  isSettingKey,
  MOVED_VARIABLES,
  readApiConfig,
  readConfigFile,
  readStartSettings,
  SETTING_KEYS,
  settingPlace,
  SETTINGS,
  settingSpec,
  SettingValueError,
} from '../src/config';

const complete = {
  POSTGRES_USER: 'backlog',
  POSTGRES_PASSWORD: 'example-password',
  POSTGRES_DB: 'backlog',
};
const read = (api: Record<string, unknown>, env: Record<string, string> = complete) => readApiConfig(env, { api }, CONFIG_FILE_NAME);

const folder = mkdtempSync(join(tmpdir(), 'backlog-config-test-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe('readApiConfig', () => {
  it('uses the defaults and connects to the database on the loopback address', () => {
    const config = read({});
    expect(config).toMatchObject({
      port: 3001,
      logLevel: 'info',
      runtimeEntry: null,
      configFile: CONFIG_FILE_NAME,
      database: { host: '127.0.0.1', port: 5433, user: 'backlog', password: 'example-password', database: 'backlog', poolSize: 10, timeoutMs: 2000 },
    });
    expect(config.settings.values).toEqual({ ...DEFAULT_SETTINGS, databaseUser: 'backlog', databasePassword: 'example-password', databaseName: 'backlog' });
    expect(config.settings.values.quotaThresholdPercent).toBeNull();
    expect(config.settings.sources.pollIntervalMs).toBe('default');
    expect(config.settings.sources.databaseUser).toBe('environment');
  });

  it('reads the file\'s api section, plain values and { value, about } entries alike', () => {
    const config = read({
      apiPort: 4100,
      runtimeEntry: ' C:/dev/runtime/src/run-task.ts ',
      agentProfile: { value: 'C:/dev/agent-config/developer.json', about: 'Agent profile' },
      runTimeoutSeconds: 600,
      quotaThresholdPercent: 90,
      runsFolder: 'runs\\here',
      logLevel: 'warn',
      pollIntervalMs: { value: null, about: 'null keeps the default' },
    }, { ...complete, POSTGRES_PORT: '6543' });
    expect(config.port).toBe(4100);
    expect(config.database.port).toBe(6543);
    expect(config.logLevel).toBe('warn');
    expect(config.runtimeEntry).toBe('C:/dev/runtime/src/run-task.ts');
    expect(config.settings.values).toMatchObject({
      agentProfile: 'C:/dev/agent-config/developer.json', runTimeoutSeconds: 600, quotaThresholdPercent: 90, runsFolder: 'runs\\here', pollIntervalMs: 500,
    });
    expect(config.settings.sources).toMatchObject({ runTimeoutSeconds: 'file', pollIntervalMs: 'default', databasePort: 'environment' });
  });

  it('names every missing variable without printing values', () => {
    const missing = () => read({}, { POSTGRES_PASSWORD: 'secret-value' });
    expect(missing).toThrow(ConfigError);
    expect(missing).toThrow('Missing environment variables: POSTGRES_USER, POSTGRES_DB');
    expect(missing).not.toThrow(/secret-value/);
    expect(() => read({}, { ...complete, POSTGRES_DB: '  ' })).toThrow('POSTGRES_DB');
    expect(() => read({}, { ...complete, POSTGRES_PORT: 'x' })).toThrow('Invalid environment variables (see docs/settings.md): POSTGRES_PORT: ');
  });

  it.each([
    ['apiPort', 'abc'], ['apiPort', 70000], ['apiPort', -1], ['apiPort', 0], ['apiPort', 3.5], ['apiPort', '3001'],
    ['runTimeoutSeconds', 0], ['quotaThresholdPercent', 101], ['quotaThresholdPercent', 0], ['pollIntervalMs', 10],
    ['logLevel', 'loud'], ['agentProfile', 'relative/profile.json'], ['runsFolder', '../outside'],
    ['eventsFile', 'a/b.jsonl'], ['handoffFile', 'C:/x.md'],
  ])('stops the start on api.%s = %j, naming the setting', (key, value) => {
    expect(() => read({ [key]: value })).toThrow(ConfigError);
    expect(() => read({ [key]: value })).toThrow(`api.${key}: `);
  });

  it('stops while .env still sets a value that moved to the file, naming where it goes now', () => {
    expect(() => read({}, { ...complete, API_PORT: '3001', BT_WEB_API_TIMEOUT_MS: '1' }))
      .toThrow('Settings are now in backlog.config.json, not in .env: move API_PORT to api.apiPort, move BT_WEB_API_TIMEOUT_MS to web.apiTimeoutMs');
    expect(() => read({}, { ...complete, API_PORT: ' ' })).not.toThrow();
    for (const place of Object.values(MOVED_VARIABLES)) {
      const [section, key] = place.split('.') as [string, string];
      if (section === 'api') expect(isSettingKey(key) && settingPlace(key), place).toBe(place);
    }
  });

  it('lists every problem at once and refuses unknown names and database values in the file', () => {
    expect(() => read({ apiPort: 'x', scanBatchSize: 0 })).toThrow(/api\.apiPort: .*; api\.scanBatchSize: /);
    expect(() => read({ pollIntervalMS: 500 })).toThrow('api.pollIntervalMS is not a setting of the file');
    expect(() => read({ databasePassword: 'x' })).toThrow('set POSTGRES_PASSWORD in .env');
    expect(() => readStartSettings(complete, { api: [] })).toThrow('api must be an object of settings');
  });
});

describe('the configuration file', () => {
  it('is backlog.config.json at the repository root unless BT_CONFIG_FILE points elsewhere', () => {
    const root = join(__dirname, '..', '..', '..');
    expect(configFilePath({}, __dirname)).toBe(join(root, CONFIG_FILE_NAME));
    expect(configFilePath({ BT_CONFIG_FILE: 'other.json' }, __dirname)).toBe(join(root, 'other.json'));
    expect(configFilePath({ BT_CONFIG_FILE: join(folder, 'x.json') }, __dirname)).toBe(join(folder, 'x.json'));
  });

  it('is empty when missing, and refuses text that is not a JSON object of known sections', () => {
    expect(readConfigFile(join(folder, 'missing.json'))).toEqual({});
    const file = join(folder, 'bad.json');
    writeFileSync(file, '{ "api": { "apiPort": 1, } }');
    expect(() => readConfigFile(file)).toThrow(`${file} is not valid JSON`);
    writeFileSync(file, '[]');
    expect(() => readConfigFile(file)).toThrow('must hold a JSON object');
    writeFileSync(file, '{ "apii": {} }');
    expect(() => readConfigFile(file)).toThrow('apii is not a section');
    writeFileSync(file, '\uFEFF{ "about": "note", "api": { "apiPort": 4000 }, "web": {}, "scripts": {} }');
    expect(readConfigFile(file)).toMatchObject({ api: { apiPort: 4000 } });
  });

  it('is listed in full by backlog.config.example.json, every value at its default with a note', () => {
    const example = readConfigFile(join(__dirname, '..', '..', '..', 'backlog.config.example.json'));
    const api = example['api'] as Record<string, { value: unknown; about: string }>;
    const fileKeys = SETTING_KEYS.filter((key) => settingSpec(key).env === undefined);
    expect(Object.keys(api).sort()).toEqual([...fileKeys].sort());
    for (const key of fileKeys) {
      expect(api[key]!.value, key).toEqual(settingSpec(key).default);
      expect(api[key]!.about.trim(), key).not.toBe('');
    }
    expect(() => read(api)).not.toThrow();
  });
});

describe('settings catalogue', () => {
  it('gives every setting a unique place and a default within its bounds', () => {
    const places = SETTING_KEYS.map(settingPlace);
    expect(new Set(places).size).toBe(places.length);
    for (const key of SETTING_KEYS) {
      const spec = settingSpec(key);
      if (spec.kind === 'text' && spec.required === true) continue;
      expect(checkSettingValue(key, spec.default), key).toEqual(spec.default);
    }
  });

  it('keeps in the environment only the database values Docker Compose reads', () => {
    expect(SETTING_KEYS.filter((key) => settingSpec(key).env !== undefined).map((key) => settingSpec(key).env))
      .toEqual(['POSTGRES_PORT', 'POSTGRES_USER', 'POSTGRES_PASSWORD', 'POSTGRES_DB']);
  });

  it('accepts numbers from text only for whole numbers and clears optional values with empty text', () => {
    expect(checkSettingValue('pollIntervalMs', '750', true)).toBe(750);
    expect(() => checkSettingValue('pollIntervalMs', '750')).toThrow(SettingValueError);
    expect(() => checkSettingValue('pollIntervalMs', '7.5e2', true)).toThrow('Run events polling interval must be a whole number from 100 to 60000 (ms)');
    expect(checkSettingValue('agentProfile', '')).toBeNull();
    expect(checkSettingValue('agentProfile', '/home/me/profile.json')).toBe('/home/me/profile.json');
    expect(checkSettingValue('quotaThresholdPercent', '', true)).toBeNull();
    expect(checkSettingValue('quotaThresholdPercent', null)).toBeNull();
    expect(checkSettingValue('quotaThresholdPercent', '90', true)).toBe(90);
  });

  it('is documented: docs/settings.md lists every setting where it is set, with its default', () => {
    const doc = readFileSync(join(__dirname, '../../../docs/settings.md'), 'utf8');
    for (const key of SETTING_KEYS) {
      const place = settingPlace(key);
      const value = SETTINGS[key].default as string | number | null;
      const shown = value === null || value === '' ? 'not set' : `\`${String(value)}\``;
      expect(doc, place).toMatch(new RegExp(`\\| \`${place}\` \\|[^\\n]*\\| ${shown.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\|`));
    }
  });
});
