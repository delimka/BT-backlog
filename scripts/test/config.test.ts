import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { configFilePath, REPO_ROOT, SCRIPT_SETTINGS, ScriptConfigError, scriptSettingPlace, scriptSettings } from '../lib/config.ts';

describe('script settings', () => {
  it('uses the defaults and reads the file\'s scripts section', () => {
    expect(scriptSettings({})).toEqual({ commandTimeoutMs: 600000, queryTimeoutMs: 30000, backupFolder: 'backups', databaseService: 'db' });
    expect(scriptSettings({ about: 'note', api: {}, scripts: { queryTimeoutMs: 5000, backupFolder: { value: 'dumps/daily', about: 'x' }, databaseService: 'postgres' } }))
      .toMatchObject({ queryTimeoutMs: 5000, backupFolder: 'dumps/daily', databaseService: 'postgres' });
    expect(configFilePath({})).toBe(join(REPO_ROOT, 'backlog.config.json'));
  });

  it.each([['commandTimeoutMs', 10], ['queryTimeoutMs', 'later'], ['backupFolder', '../outside'], ['databaseService', 'db; rm'], ['queryTimeoutMS', 5000]])(
    'refuses scripts.%s = %j naming the setting', (key, value) => {
      expect(() => scriptSettings({ scripts: { [key]: value } })).toThrow(ScriptConfigError);
      expect(() => scriptSettings({ scripts: { [key]: value } })).toThrow(`scripts.${key}`);
    },
  );

  it('is listed in backlog.config.example.json and docs/settings.md with every default', () => {
    const doc = readFileSync(join(REPO_ROOT, 'docs', 'settings.md'), 'utf8');
    const example = JSON.parse(readFileSync(join(REPO_ROOT, 'backlog.config.example.json'), 'utf8')) as { scripts: Record<string, { value: unknown }> };
    expect(Object.keys(example.scripts).sort()).toEqual(Object.keys(SCRIPT_SETTINGS).sort());
    for (const [key, spec] of Object.entries(SCRIPT_SETTINGS)) {
      expect(example.scripts[key]?.value, key).toBe(spec.default);
      expect(doc).toMatch(new RegExp(`\\| \`${scriptSettingPlace(key)}\` \\|[^\\n]*\\| \`${String(spec.default)}\` \\|`));
    }
  });
});
