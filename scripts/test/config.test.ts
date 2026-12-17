import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT, SCRIPT_SETTINGS, ScriptConfigError, scriptSettings } from '../lib/config.ts';

describe('script settings', () => {
  it('uses the defaults and reads overrides', () => {
    expect(scriptSettings({})).toEqual({ commandTimeoutMs: 600000, queryTimeoutMs: 30000, backupFolder: 'backups', databaseService: 'db' });
    expect(scriptSettings({ BT_DB_QUERY_TIMEOUT_MS: '5000', BT_BACKUP_FOLDER: 'dumps/daily', BT_DB_SERVICE: 'postgres' }))
      .toMatchObject({ queryTimeoutMs: 5000, backupFolder: 'dumps/daily', databaseService: 'postgres' });
  });

  it.each([['BT_DB_COMMAND_TIMEOUT_MS', '10'], ['BT_DB_QUERY_TIMEOUT_MS', 'later'], ['BT_BACKUP_FOLDER', '../outside'], ['BT_DB_SERVICE', 'db; rm']])(
    'refuses %s=%s naming the variable', (name, value) => {
      expect(() => scriptSettings({ [name]: value })).toThrow(ScriptConfigError);
      expect(() => scriptSettings({ [name]: value })).toThrow(name);
    },
  );

  it('is documented in docs/settings.md with every default', () => {
    const doc = readFileSync(join(REPO_ROOT, 'docs', 'settings.md'), 'utf8');
    for (const spec of Object.values(SCRIPT_SETTINGS)) {
      expect(doc).toMatch(new RegExp(`\\| \`${spec.env}\` \\|[^\\n]*\\| \`${String(spec.default)}\` \\|`));
    }
  });
});
