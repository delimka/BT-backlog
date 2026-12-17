import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { checkSettingValue, crossSettingProblems, isLoopbackUrl } from '../../src/config';
import { InputError } from '../../src/common/input';
import { SettingsFile } from '../../src/settings/settings-file';
import { createTestConfigFile, testStartSettings, type TestConfigFile } from '../support/test-settings';

// The configuration file while the API runs: a hand edit during a save is not overwritten (QA of 012, L1), and the
// rule between the local model's address and its permission (task 013).
let file: TestConfigFile | undefined;

afterEach(() => {
  file?.remove();
  file = undefined;
});

describe('settings file writes', () => {
  it('does not overwrite a hand edit made while a save runs', async () => {
    file = createTestConfigFile({ pollIntervalMs: 600 });
    const settings = new SettingsFile(file.path, testStartSettings({ pollIntervalMs: 600 }));
    const edit = { api: { pollIntervalMs: 600, scanIntervalMs: 9000 } };
    const save = settings.write(new Map([['pollIntervalMs', 700]]), () => {
      file!.write(edit);
      return Promise.resolve();
    });
    await expect(save).rejects.toThrow('was changed while the setting was saved');
    expect(JSON.parse(readFileSync(file.path, 'utf8'))).toEqual(edit);
  });

  it('refuses values that break a rule between settings, naming the setting this save changed', async () => {
    file = createTestConfigFile({ helperAllowRemote: true, helperUrl: 'http://10.0.0.5:11434' });
    const settings = new SettingsFile(file.path, testStartSettings({ helperAllowRemote: true, helperUrl: 'http://10.0.0.5:11434' }));
    const error = await settings.write(new Map([['helperAllowRemote', false]]), () => Promise.resolve()).then(() => undefined, (caught: unknown) => caught);
    expect(error).toBeInstanceOf(InputError);
    expect((error as InputError).field).toBe('helperAllowRemote');
  });
});

describe('local model address', () => {
  it('counts only this computer as local', () => {
    for (const url of ['http://127.0.0.1:11434', 'http://localhost:11434', 'http://[::1]:11434', 'https://127.1.2.3']) expect(isLoopbackUrl(url), url).toBe(true);
    for (const url of ['http://192.168.1.2:11434', 'http://localhost.example.com', 'http://0.0.0.0:11434', 'not a url']) expect(isLoopbackUrl(url), url).toBe(false);
  });

  it('needs the permission for another computer', () => {
    expect(crossSettingProblems({})).toEqual([]);
    expect(crossSettingProblems({ helperUrl: 'http://10.0.0.5:11434' })[0]?.key).toBe('helperUrl');
    expect(crossSettingProblems({ helperUrl: 'http://10.0.0.5:11434', helperAllowRemote: true })).toEqual([]);
  });

  it('checks addresses and switches', () => {
    expect(checkSettingValue('helperUrl', ' http://127.0.0.1:11434/ ')).toBe('http://127.0.0.1:11434');
    expect(() => checkSettingValue('helperUrl', 'http://user:pw@127.0.0.1')).toThrow('without a user name');
    expect(() => checkSettingValue('helperUrl', 'http://127.0.0.1/?a=1')).toThrow('without a user name, query or fragment');
    expect(() => checkSettingValue('helperUrl', '127.0.0.1:11434')).toThrow('http or https');
    expect(checkSettingValue('helperEnabled', true)).toBe(true);
    expect(checkSettingValue('helperEnabled', 'false', true)).toBe(false);
    expect(() => checkSettingValue('helperEnabled', 'false')).toThrow('must be true or false');
    expect(() => checkSettingValue('helperEnabled', 1, true)).toThrow('must be true or false');
  });
});
