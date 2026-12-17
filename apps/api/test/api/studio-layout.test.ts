import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { importTasks } from '../../src/import/import-tasks';
import { saveSettings } from '../../src/settings/settings.repository';
import { startTestApi, type TestApi } from '../support/test-api';

// The studio's real layout (task 012, live check 2026-12-17): task files in `products/<app>/tasks/`, while the
// runtime runs in the studio root and keeps its runs in `docs/.agent-runs/` there. An import from the studio root
// must give the project that root as its run workspace, so runs started from the command line are found and
// linked, and runs started in the app run there. Needs the Docker database.
const FAKE_RUNTIME = join(__dirname, '..', 'fixtures', 'fake-runtime.mjs');

let api: TestApi;
let studio: string;
const slashes = (path: string) => path.replaceAll('\\', '/');
const task = (id: string, title: string) => `---\nid: ${id}\ntitle: "${title}"\nrole: developer\nstatus: todo\n---\n\n# ${id} - ${title}\n`;

async function until<T>(read: () => Promise<T | undefined>, what: string): Promise<T> {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 100));
  }
}

beforeAll(async () => {
  studio = mkdtempSync(join(tmpdir(), 'backlog studio '));
  mkdirSync(join(studio, 'docs', '.agent-runs'), { recursive: true });
  writeFileSync(join(studio, 'docs', 'HANDOFF.md'), '# Studio handoff\n');
  mkdirSync(join(studio, 'products', 'demo-app', 'tasks'), { recursive: true });
  writeFileSync(join(studio, 'products', 'demo-app', 'tasks', '001-first.md'), task('001', 'First'));
  writeFileSync(join(studio, 'products', 'demo-app', 'tasks', '002-second.md'), task('002', 'Second'));
  mkdirSync(join(studio, 'products', 'old-app', 'tasks'), { recursive: true });
  writeFileSync(join(studio, 'products', 'old-app', 'tasks', '001-old.md'), task('001', 'Old'));
  api = await startTestApi(__dirname, { runtimeEntry: FAKE_RUNTIME, env: { BT_RUN_TIMEOUT_SECONDS: '60' } });
  await saveSettings(api.testDb.db, { values: { scanIntervalMs: 200 } });
}, 30_000);

afterAll(async () => {
  await api?.close();
  delete process.env.FAKE_RUNTIME_SCENARIO;
  rmSync(studio, { recursive: true, force: true });
});

it('imports products with the studio root as run workspace, also for a project imported before', async () => {
  // A project from an import before task 012: the product folder as its only path.
  await api.testDb.db.insertInto('projects').values({ name: 'old-app', repositoryPath: slashes(join(studio, 'products', 'old-app')) }).execute();
  const report = await importTasks(api.testDb.db, join(studio, 'products'));
  expect(report.failed).toEqual([]);
  const projects = await api.testDb.db.selectFrom('projects').select(['name', 'repositoryPath', 'workspacePath']).orderBy('name').execute();
  expect(projects).toEqual([
    { name: 'demo-app', repositoryPath: slashes(join(studio, 'products', 'demo-app')), workspacePath: slashes(studio) },
    { name: 'old-app', repositoryPath: slashes(join(studio, 'products', 'old-app')), workspacePath: slashes(studio) },
  ]);
  // A workspace changed in the app is kept by the next import.
  await api.testDb.db.updateTable('projects').set({ workspacePath: 'C:/elsewhere' }).where('name', '=', 'old-app').execute();
  expect((await importTasks(api.testDb.db, studio)).workspacesSet).toEqual([]);
  await api.testDb.db.updateTable('projects').set({ workspacePath: slashes(studio) }).where('name', '=', 'old-app').execute();
});

it('finds and links a run started from the command line in the studio root', async () => {
  const project = await api.testDb.db.selectFrom('projects').select('id').where('name', '=', 'demo-app').executeTakeFirstOrThrow();
  const first = await api.testDb.db.selectFrom('tasks').select('id').where('sourceFile', '=', 'demo-app/tasks/001-first.md').executeTakeFirstOrThrow();
  const child = spawn(process.execPath, [FAKE_RUNTIME, '--workspace', studio, '--task', 'products/demo-app/tasks/001-first.md',
    '--start', 'codex', '--run-id', 'cli-studio'], { env: { ...process.env, FAKE_RUNTIME_SCENARIO: 'switch' }, stdio: 'ignore' });
  await new Promise((done) => child.once('exit', done));
  const run = await until(async () => {
    const runs = (await api.request('GET', `/projects/${project.id}/runs`)).body as { externalRunId: string; taskId: string; status: string }[];
    return runs.find((item) => item.externalRunId === 'cli-studio' && item.status !== 'running');
  }, 'the command line run');
  expect(run).toMatchObject({ taskId: first.id, status: 'succeeded' });
});

it('starts an app run in the studio root, with the task file path the runtime expects there', async () => {
  const second = await api.testDb.db.selectFrom('tasks').select('id').where('sourceFile', '=', 'demo-app/tasks/002-second.md').executeTakeFirstOrThrow();
  process.env.FAKE_RUNTIME_SCENARIO = 'switch';
  const started = await api.request('POST', `/tasks/${second.id}/runs`, { provider: 'claude' });
  expect(started.status).toBe(201);
  const { run } = started.body as { run: { id: string; runDirectory: string } };
  expect(slashes(run.runDirectory).startsWith(`${slashes(studio)}/docs/.agent-runs/backlog-`)).toBe(true);
  const done = await until(async () => {
    const current = (await api.request('GET', `/runs/${run.id}`)).body as { status: string };
    return current.status === 'running' ? undefined : current;
  }, 'the app run');
  expect(done.status).toBe('succeeded');
  const args = (JSON.parse(readFileSync(join(studio, 'fake-runtime-args.json'), 'utf8')) as { args: string[] }).args;
  expect(args[args.indexOf('--workspace') + 1]).toBe(slashes(studio));
});
