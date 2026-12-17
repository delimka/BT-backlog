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
  env: string;
  scope: string;
  secret: boolean;
  isSet: boolean;
  value: unknown;
  default: unknown;
  source: string;
  changedAt: string | null;
  changedBy: string | null;
}

interface RunBody {
  id: string;
  status: string;
  quotaThreshold: number | null;
  permissionProfile: string;
  taskFile: string;
}

let api: TestApi;
let workspace: string;
let projectId: string;

const settings = async () => (await api.request('GET', '/settings')).body as SettingBody[];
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
  api = await startTestApi(__dirname, { runtimeEntry: FAKE_RUNTIME, env: { BT_RUN_TIMEOUT_SECONDS: '60' } });
  projectId = ((await api.request('POST', '/projects', { name: 'Settings', repositoryPath: workspace })).body as { id: string }).id;
}, 30_000);

afterAll(async () => {
  await api?.close();
  delete process.env.FAKE_RUNTIME_SCENARIO;
  rmSync(workspace, { recursive: true, force: true });
});

describe('GET /settings', () => {
  it('lists every setting with its value, default and source, and never a secret', async () => {
    const list = await settings();
    expect(list.map((item) => item.key)).toEqual(SETTING_KEYS);
    expect(list.find((item) => item.key === 'databasePassword')).toMatchObject({ secret: true, isSet: true, value: null, default: null, scope: 'restart' });
    expect(JSON.stringify(list)).not.toContain(process.env.POSTGRES_PASSWORD ?? 'no password');
    expect(list.find((item) => item.key === 'runTimeoutSeconds')).toMatchObject({ value: 60, default: 3600, source: 'environment', scope: 'runtime', env: 'BT_RUN_TIMEOUT_SECONDS' });
    expect(list.find((item) => item.key === 'pollIntervalMs')).toMatchObject({ value: 500, default: 500, source: 'default', changedAt: null, changedBy: null });
    expect(list.find((item) => item.key === 'apiPort')).toMatchObject({ scope: 'restart', env: 'API_PORT' });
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
    expect(restart.body).toMatchObject({ field: 'apiPort', message: expect.stringContaining('set API_PORT in .env and restart') as unknown });
    expect((await save({ nope: 1 })).body).toMatchObject({ field: 'nope' });
    expect((await save({ runsFolder: '../elsewhere' })).body).toMatchObject({ field: 'runsFolder' });
    expect((await save({ agentProfile: 'relative.json' })).body).toMatchObject({ field: 'agentProfile' });
    expect((await api.request('PATCH', '/settings', { values: [] })).status).toBe(400);
  });

  it('saves run-time settings with who and when; the next run start uses them without a restart', async () => {
    const saved = await save({ quotaThresholdPercent: 70, runTimeoutSeconds: '120' });
    expect(saved.status).toBe(200);
    const threshold = (saved.body as SettingBody[]).find((item) => item.key === 'quotaThresholdPercent')!;
    expect(threshold).toMatchObject({ value: 70, source: 'database', changedBy: 'owner' });
    expect(Date.now() - Date.parse(threshold.changedAt!)).toBeLessThan(60_000);

    const run = await startRun('Uses the saved threshold');
    expect(run.quotaThreshold).toBe(70);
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
    expect(run).toMatchObject({ quotaThreshold: 70, permissionProfile: profile });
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
    expect((await save({ agentProfile: null })).status).toBe(200);
  });

  it('goes back to the start value with null and keeps every change', async () => {
    const reset = await save({ runTimeoutSeconds: null });
    expect((reset.body as SettingBody[]).find((item) => item.key === 'runTimeoutSeconds')).toMatchObject({ value: 60, source: 'environment', changedBy: 'owner' });
    const changes = await api.testDb.db.selectFrom('settingChanges').select(['key', 'oldValue', 'newValue', 'changedBy'])
      .where('key', '=', 'runTimeoutSeconds').orderBy('id').execute();
    expect(changes).toEqual([
      { key: 'runTimeoutSeconds', oldValue: null, newValue: 120, changedBy: 'owner' },
      { key: 'runTimeoutSeconds', oldValue: 120, newValue: null, changedBy: 'owner' },
    ]);
    // Saving the same value again records nothing.
    await save({ quotaThresholdPercent: 70 });
    expect(await api.testDb.db.selectFrom('settingChanges').select('id').where('key', '=', 'quotaThresholdPercent').execute()).toHaveLength(1);
  });
});
