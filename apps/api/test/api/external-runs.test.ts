import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { saveSettings } from '../../src/settings/settings.repository';
import { startTestApi, type TestApi } from '../support/test-api';

// Runs started outside the app (task 011): the fake runtime is started the way the command line starts the real
// one, and the API finds its folder. Needs the Docker database.
const FAKE_RUNTIME = join(__dirname, '..', 'fixtures', 'fake-runtime.mjs');
const TASK_FILE = 'products/alpha/tasks/011-example.md';

interface RunBody {
  id: string;
  taskId: string | null;
  projectId: string;
  origin: string;
  externalRunId: string | null;
  status: string;
  provider: string;
  providerOrder: string[];
  permissionProfile: string;
  finalMessage: string | null;
  commits: string[];
}

let api: TestApi;
let repository: string;
let projectId: string;
let taskId: string;
const children: ChildProcess[] = [];

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until<T>(read: () => Promise<T | undefined>, what: string, timeout = 20_000): Promise<T> {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await wait(100);
  }
}

/** Starts the fake runtime as the command line would: the API does not know the run. */
function startOutside(runId: string, scenario: string): ChildProcess {
  const child = spawn(process.execPath, [FAKE_RUNTIME, '--workspace', repository, '--task', TASK_FILE, '--start', 'codex', '--run-id', runId], {
    env: { ...process.env, FAKE_RUNTIME_SCENARIO: scenario },
    stdio: 'ignore',
  });
  children.push(child);
  return child;
}

const exited = (child: ChildProcess) =>
  child.exitCode !== null ? Promise.resolve() : new Promise<void>((resolve) => child.once('exit', () => resolve()));

async function projectRuns(): Promise<RunBody[]> {
  const response = await api.request('GET', `/projects/${projectId}/runs`);
  expect(response.status).toBe(200);
  return response.body as RunBody[];
}

beforeAll(async () => {
  repository = mkdtempSync(join(tmpdir(), 'backlog external '));
  mkdirSync(join(repository, 'docs', '.agent-runs'), { recursive: true });
  writeFileSync(join(repository, 'docs', 'HANDOFF.md'), '# Handoff\n');
  mkdirSync(join(repository, 'products', 'alpha', 'tasks'), { recursive: true });
  writeFileSync(join(repository, TASK_FILE), '---\nid: 011\nstatus: todo\n---\n\n# Example\n');
  api = await startTestApi(__dirname, { runtimeEntry: FAKE_RUNTIME, env: { BT_RUN_TIMEOUT_SECONDS: '60' } });
  await saveSettings(api.testDb.db, { values: { scanIntervalMs: 200 } });
  // The runtime reports the workspace with backslashes; the project may be saved with other case and slashes.
  const projectPath = process.platform === 'win32' ? repository.replaceAll('\\', '/').toUpperCase() : repository;
  projectId = ((await api.request('POST', '/projects', { name: 'External', repositoryPath: projectPath })).body as { id: string }).id;
  taskId = ((await api.request('POST', '/tasks', { projectId, title: 'Example', role: 'developer' })).body as { id: string }).id;
  await api.testDb.db.updateTable('tasks').set({ sourceFile: 'alpha/tasks/011-example.md' }).where('id', '=', taskId).execute();
}, 30_000);

afterAll(async () => {
  await Promise.all(children.map(async (child) => { if (child.exitCode === null) child.kill(); await exited(child); }));
  await api?.close();
  rmSync(repository, { recursive: true, force: true });
});

it('follows a run started outside the app through an API restart, refuses a second start and leaves the folder alone', async () => {
  const child = startOutside('cli-stream', 'stream');
  const run = await until(async () => (await projectRuns()).find((item) => item.externalRunId === 'cli-stream'), 'the external run');
  expect(run).toMatchObject({ taskId, projectId, origin: 'external', status: 'running', providerOrder: ['codex', 'claude'], permissionProfile: 'runtime default' });
  expect(((await api.request('GET', `/tasks/${taskId}/runs`)).body as RunBody[]).map((item) => item.id)).toEqual([run.id]);

  const refused = await api.request('POST', `/tasks/${taskId}/runs`, { provider: 'claude' });
  expect(refused.status).toBe(409);
  expect((refused.body as { message: string }).message).toMatch(/started outside the app.*still working/);

  // Restart while the runtime is still writing.
  await until(async () => {
    const events = (await api.request('GET', `/runs/${run.id}/events`)).body as unknown[];
    return events.length >= 5 ? true : undefined;
  }, 'the first events');
  await api.restart();
  const before = readFileSync(join(repository, 'docs', '.agent-runs', 'cli-stream', 'events.jsonl'), 'utf8');
  expect(before).not.toMatch(/"run\.finished"[^\n]*\n$/);

  await exited(child);
  const done = await until(async () => {
    const current = (await api.request('GET', `/runs/${run.id}`)).body as RunBody;
    return current.status === 'running' ? undefined : current;
  }, 'the run to finish');
  expect(done).toMatchObject({ status: 'succeeded', provider: 'claude', finalMessage: 'Implemented the change.', commits: ['abc123 Add the change'] });
  const lines = readFileSync(join(repository, 'docs', '.agent-runs', 'cli-stream', 'events.jsonl'), 'utf8').split('\n').filter(Boolean);
  const events = (await api.request('GET', `/runs/${run.id}/events`)).body as { sequence: number }[];
  expect(events.map((event) => event.sequence)).toEqual(lines.map((_, index) => index + 1));
  // The app wrote nothing into the folder and left the task's status to the owner's import.
  expect(readdirSync(join(repository, 'docs', '.agent-runs', 'cli-stream'))).toEqual(['events.jsonl']);
  expect(((await api.request('GET', `/tasks/${taskId}`)).body as { status: string }).status).toBe('todo');
  expect((await projectRuns()).filter((item) => item.externalRunId === 'cli-stream')).toHaveLength(1);
}, 60_000);

it('starts a run from the app once the external run has ended, and lists both in the project', async () => {
  const started = await api.request('POST', `/tasks/${taskId}/runs`, { provider: 'claude' });
  expect(started.status).toBe(201);
  const { run } = started.body as { run: RunBody };
  expect(run).toMatchObject({ origin: 'app', projectId, taskId });
  await until(async () => ((await api.request('GET', `/runs/${run.id}`)).body as RunBody).status === 'running' ? undefined : true, 'the app run');
  const runs = await projectRuns();
  expect(runs.map((item) => item.origin).sort()).toEqual(['app', 'external']);
  // The app's own run folder is not registered a second time as external.
  await wait(500);
  expect(await projectRuns()).toHaveLength(2);
}, 60_000);

it('answers 404 for the runs of an unknown project', async () => {
  expect((await api.request('GET', '/projects/999999/runs')).status).toBe(404);
  expect((await api.request('GET', '/projects/abc/runs')).status).toBe(404);
});
