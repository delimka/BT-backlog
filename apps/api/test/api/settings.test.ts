import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SETTING_KEYS } from '../../src/config';
import { startTestApi, type TestApi } from '../support/test-api';

// The settings API (task 012): every setting listed, run-time settings saved with who and when, and a saved
// value used by the next run start without a restart. Needs the Docker database.
const FAKE_RUNTIME = join(__dirname, '..', 'fixtures', 'fake-runtime.mjs');

interface SettingBody {
  key: string;
  env: string | null;
  place: string;
  scope: string;
  secret: boolean;
  isSet: boolean;
  value: unknown;
  default: unknown;
  source: string;
  changedAt: string | null;
  changedBy: string | null;
  pending: { value: unknown } | null;
  fallback: { value: number | null; from: string; error: string | null } | null;
}

interface SettingsBody {
  file: { path: string; exists: boolean; error: string | null };
  settings: SettingBody[];
}

interface RunBody {
  id: string;
  status: string;
  quotaThreshold: number | null;
  quotaThresholdSource: string | null;
  permissionProfile: string;
  taskFile: string;
}

let api: TestApi;
let workspace: string;
let projectId: string;

const list = async () => (await api.request('GET', '/settings')).body as SettingsBody;
const settings = async () => (await list()).settings;
const fileApi = () => (JSON.parse(readFileSync(api.configFile.path, 'utf8')) as { api: Record<string, unknown> }).api;
const setting = async (key: string) => (await settings()).find((item) => item.key === key)!;
const save = (values: Record<string, unknown>) => api.request('PATCH', '/settings', { values });

async function startRun(title: string): Promise<RunBody> {
  const task = await api.request('POST', '/tasks', { projectId, title, role: 'developer' });
  process.env.FAKE_RUNTIME_SCENARIO = 'switch';
  const response = await api.request('POST', `/tasks/${(task.body as { id: string }).id}/runs`, { provider: 'claude' });
  expect(response.status).toBe(201);
  const { run } = response.body as { run: RunBody };
  const deadline = Date.now() + 20_000;
  for (;;) {
    const current = (await api.request('GET', `/runs/${run.id}`)).body as RunBody;
    if (current.status !== 'running') return current;
    if (Date.now() > deadline) throw new Error('The run did not finish');
    await new Promise((done) => setTimeout(done, 100));
  }
}

const launchedArgs = () => (JSON.parse(readFileSync(join(workspace, 'fake-runtime-args.json'), 'utf8')) as { args: string[] }).args;
const argAfter = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

beforeAll(async () => {
  workspace = mkdtempSync(join(tmpdir(), 'backlog settings '));
  mkdirSync(join(workspace, 'docs'));
  writeFileSync(join(workspace, 'docs', 'HANDOFF.md'), '# Handoff\n');
  api = await startTestApi(__dirname, { runtimeEntry: FAKE_RUNTIME, settings: { runTimeoutSeconds: 60 } });
  projectId = ((await api.request('POST', '/projects', { name: 'Settings', repositoryPath: workspace })).body as { id: string }).id;
}, 30_000);

afterAll(async () => {
  await api?.close();
  delete process.env.FAKE_RUNTIME_SCENARIO;
  rmSync(workspace, { recursive: true, force: true });
});

describe('GET /settings', () => {
  it('lists every setting with its value, default and source, and never a secret', async () => {
    const body = await list();
    expect(body.file).toEqual({ path: api.configFile.path, exists: true, error: null });
    const items = body.settings;
    expect(items.map((item) => item.key)).toEqual(SETTING_KEYS);
    expect(items.find((item) => item.key === 'databasePassword')).toMatchObject({ secret: true, isSet: true, value: null, default: null, scope: 'restart', env: 'POSTGRES_PASSWORD' });
    expect(JSON.stringify(body)).not.toContain(process.env.POSTGRES_PASSWORD ?? 'no password');
    expect(items.find((item) => item.key === 'runTimeoutSeconds')).toMatchObject({ value: 60, default: 3600, source: 'file', scope: 'runtime', env: null, place: 'api.runTimeoutSeconds' });
    expect(items.find((item) => item.key === 'pollIntervalMs')).toMatchObject({ value: 500, default: 500, source: 'default', changedAt: null, changedBy: null });
    expect(items.find((item) => item.key === 'apiPort')).toMatchObject({ scope: 'restart', place: 'api.apiPort', pending: null });
    // Not set: the agent profile decides, and without a profile the runtime's own default applies.
    expect(items.find((item) => item.key === 'quotaThresholdPercent')).toMatchObject({ value: null, isSet: false, fallback: { value: null, from: 'runtime', error: null } });
  });
});

describe('PATCH /settings', () => {
  it('refuses an invalid value, a restart setting or an unknown key, naming it, and saves nothing then', async () => {
    const invalid = await save({ quotaThresholdPercent: 50, pollIntervalMs: 5 });
    expect(invalid.status).toBe(400);
    expect(invalid.body).toMatchObject({ field: 'pollIntervalMs', message: 'Run events polling interval must be a whole number from 100 to 60000 (ms)' });
    expect((await setting('quotaThresholdPercent')).source).toBe('default');

    const restart = await save({ apiPort: 4000 });
    expect(restart.status).toBe(400);
    expect(restart.body).toMatchObject({ field: 'apiPort', message: expect.stringContaining('change api.apiPort in backlog.config.json and restart') as unknown });
    expect((await save({ nope: 1 })).body).toMatchObject({ field: 'nope' });
    expect((await save({ runsFolder: '../elsewhere' })).body).toMatchObject({ field: 'runsFolder' });
    expect((await save({ agentProfile: 'relative.json' })).body).toMatchObject({ field: 'agentProfile' });
    expect((await api.request('PATCH', '/settings', { values: [] })).status).toBe(400);
    expect(fileApi()).toEqual({ runTimeoutSeconds: 60 });
  });

  it('saves run-time settings with who and when; the next run start uses them without a restart', async () => {
    const saved = await save({ quotaThresholdPercent: 70, runTimeoutSeconds: '120' });
    expect(saved.status).toBe(200);
    const threshold = (saved.body as SettingsBody).settings.find((item) => item.key === 'quotaThresholdPercent')!;
    expect(threshold).toMatchObject({ value: 70, source: 'file', changedBy: 'owner' });
    expect(fileApi()).toMatchObject({ quotaThresholdPercent: 70, runTimeoutSeconds: 120 });
    expect(Date.now() - Date.parse(threshold.changedAt!)).toBeLessThan(60_000);

    const run = await startRun('Uses the saved threshold');
    expect(run).toMatchObject({ quotaThreshold: 70, quotaThresholdSource: 'app' });
    const args = launchedArgs();
    expect(argAfter(args, '--quota-threshold')).toBe('0.7');
    expect(argAfter(args, '--timeout')).toBe('120');
    expect(args).not.toContain('--profile');
  });

  it('writes the agent profile with the app\'s threshold for each run and passes the copy', async () => {
    const profileFolder = join(workspace, 'agent-config');
    mkdirSync(join(profileFolder, 'repo'), { recursive: true });
    const profile = join(profileFolder, 'developer.json');
    writeFileSync(profile, JSON.stringify({ schema: 'bt-agent-config/0', name: 'developer', providers: ['claude', 'codex'],
      quota_threshold: 0.95, permissions: { approval: 'auto', network: 'closed', write_dirs: ['repo'] } }));
    expect((await save({ agentProfile: profile })).status).toBe(200);

    const run = await startRun('Uses the profile copy');
    expect(run).toMatchObject({ quotaThreshold: 70, quotaThresholdSource: 'app', permissionProfile: profile });
    const args = launchedArgs();
    expect(args).not.toContain('--quota-threshold');
    const copy = argAfter(args, '--profile')!;
    expect(resolve(copy)).toBe(resolve(join(run.taskFile, '..', 'profile.json')));
    const written = JSON.parse(readFileSync(copy, 'utf8')) as { quota_threshold: number; name: string; permissions: { write_dirs: string[] } };
    expect(written).toMatchObject({ name: 'developer', quota_threshold: 0.7 });
    expect(written.permissions.write_dirs).toEqual([join(profileFolder, 'repo')]);
    expect(JSON.parse(readFileSync(profile, 'utf8'))).toMatchObject({ quota_threshold: 0.95 });

    writeFileSync(profile, 'not JSON');
    const task = await api.request('POST', '/tasks', { projectId, title: 'Broken profile', role: 'developer' });
    const refused = await api.request('POST', `/tasks/${(task.body as { id: string }).id}/runs`, { provider: 'claude' });
    expect(refused.status).toBe(503);
    expect(refused.text).toContain('cannot be read');
    expect((await setting('quotaThresholdPercent')).fallback).toMatchObject({ from: 'profile', error: expect.stringContaining('cannot be read') as unknown });
    writeFileSync(profile, JSON.stringify({ schema: 'bt-agent-config/0', name: 'developer', providers: ['claude'], quota_threshold: 0.95 }));
  });

  it('leaves the threshold to the agent profile when it is not set, and passes the profile as it is', async () => {
    expect((await save({ quotaThresholdPercent: null })).status).toBe(200);
    const profile = (await setting('agentProfile')).value as string;
    expect(await setting('quotaThresholdPercent')).toMatchObject({ value: null, source: 'default', fallback: { value: 95, from: 'profile', error: null } });
    const run = await startRun('Uses the profile threshold');
    expect(run).toMatchObject({ quotaThreshold: 95, quotaThresholdSource: 'profile' });
    const args = launchedArgs();
    expect(args).not.toContain('--quota-threshold');
    expect(argAfter(args, '--profile')).toBe(profile);

    expect((await save({ agentProfile: null })).status).toBe(200);
    const runtimeDefault = await startRun('Uses the runtime default');
    expect(runtimeDefault).toMatchObject({ quotaThreshold: null, quotaThresholdSource: 'runtime' });
    expect(launchedArgs()).not.toContain('--quota-threshold');
    expect(launchedArgs()).not.toContain('--profile');
    await save({ quotaThresholdPercent: 70 });
  });

  it('picks up a hand edit of the file without a restart, and keeps the last valid values while it is invalid', async () => {
    api.configFile.write({ about: 'edited by hand', api: { ...fileApi(), runTimeoutSeconds: 90, apiPort: 4321 } });
    expect(await setting('runTimeoutSeconds')).toMatchObject({ value: 90, source: 'file', changedAt: null });
    // A restart setting applies after a restart; the page shows the value waiting in the file.
    expect(await setting('apiPort')).toMatchObject({ value: 3001, pending: { value: 4321 } });
    await startRun('Uses the edited time limit');
    expect(argAfter(launchedArgs(), '--timeout')).toBe('90');

    api.configFile.write('{ "api": { "runTimeoutSeconds": 0 } }');
    const invalid = await list();
    expect(invalid.file.error).toContain('api.runTimeoutSeconds: Time limit per provider attempt must be a whole number');
    expect(invalid.settings.find((item) => item.key === 'runTimeoutSeconds')).toMatchObject({ value: 90 });
    const refused = await save({ pollIntervalMs: 1000 });
    expect(refused.status).toBe(409);
    expect(refused.text).toContain('Fix ');

    api.configFile.write({ about: 'edited by hand', api: { runTimeoutSeconds: { value: 120, about: 'per attempt' }, apiPort: 4321 } });
    expect((await save({ runTimeoutSeconds: 60, quotaThresholdPercent: 70 })).status).toBe(200);
    // The page writes only the values it changes: notes and the rest of the file stay.
    expect(JSON.parse(readFileSync(api.configFile.path, 'utf8'))).toEqual({
      about: 'edited by hand', api: { runTimeoutSeconds: { value: 60, about: 'per attempt' }, apiPort: 4321, quotaThresholdPercent: 70 },
    });
  });

  it('goes back to the default with null and keeps every change', async () => {
    const reset = await save({ runTimeoutSeconds: null });
    expect((reset.body as SettingsBody).settings.find((item) => item.key === 'runTimeoutSeconds')).toMatchObject({ value: 3600, source: 'default', changedBy: 'owner' });
    const changes = await api.testDb.db.selectFrom('settingChanges').select(['key', 'oldValue', 'newValue', 'changedBy'])
      .where('key', '=', 'runTimeoutSeconds').orderBy('id').execute();
    expect(changes).toEqual([
      { key: 'runTimeoutSeconds', oldValue: 60, newValue: 120, changedBy: 'owner' },
      { key: 'runTimeoutSeconds', oldValue: 120, newValue: 60, changedBy: 'owner' },
      { key: 'runTimeoutSeconds', oldValue: 60, newValue: null, changedBy: 'owner' },
    ]);
    expect(fileApi()['runTimeoutSeconds']).toEqual({ value: null, about: 'per attempt' });
    // Saving the same value again records nothing.
    const before = (await api.testDb.db.selectFrom('settingChanges').select('id').where('key', '=', 'quotaThresholdPercent').execute()).length;
    await save({ quotaThresholdPercent: 70 });
    expect(await api.testDb.db.selectFrom('settingChanges').select('id').where('key', '=', 'quotaThresholdPercent').execute()).toHaveLength(before);
  });
});
