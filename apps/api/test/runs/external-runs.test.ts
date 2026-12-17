import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { migrateToLatest } from '../../src/database/migrator';
import { createProject } from '../../src/projects/projects.repository';
import { DEFAULT_RUN_SETTINGS } from '../../src/config';
import { ExternalRunsScanner } from '../../src/runs/external-runs';
import { getRun, listRunEvents } from '../../src/runs/runs.repository';
import { RunsWorker } from '../../src/runs/runs.worker';
import { createTask } from '../../src/tasks/tasks.repository';
import { createTestDatabase, requireTestDatabase, type TestDatabase } from '../support/test-database';
import { createTestConfigFile, testSettings, type TestConfigFile } from '../support/test-settings';

let db: TestDatabase;
let workspace: string;
let projectId: string;
let config: TestConfigFile;
/** Edits the configuration file's `api` section by hand; the next worker poll reads it. */
const setFile = (values: Record<string, unknown>) => config.write({ api: values });
const line = (seq: number, type: string, fields: Record<string, unknown> = {}) =>
  JSON.stringify({ schema: 'bt-run-events/1', seq, type, time: '2026-12-01T10:00:00Z', ...fields }) + '\n';
const worker = () => new RunsWorker(db.db, { runtimeEntry: null }, testSettings(db.db, config.path));
function folder(id: string, task = 'products/alpha/tasks/011-example.md') {
  const directory = join(workspace, 'docs/.agent-runs', id);
  mkdirSync(directory, { recursive: true });
  const file = join(directory, 'events.jsonl');
  writeFileSync(file, line(1, 'run.started', { task, workspace, providers: ['codex', 'claude'],
    profile: { name: 'developer' }, permissions: { network: 'closed', write_dirs: ['repo'] } }));
  return { directory, file };
}
beforeAll(async () => {
  db = await createTestDatabase(await requireTestDatabase(__dirname));
  await migrateToLatest(db.db);
  workspace = mkdtempSync(join(tmpdir(), 'backlog-external-'));
  config = createTestConfigFile();
  projectId = (await createProject(db.db, { name: 'External', repositoryPath: workspace })).id;
});
afterAll(async () => { await db?.drop(); rmSync(workspace, { recursive: true, force: true }); config?.remove(); });

it('discovers and links a CLI run, keeps metadata and its folder id, resumes without gaps and never writes to the folder', async () => {
  const task = await createTask(db.db, { projectId, title: 'Imported', department: 'product-engineering', role: 'developer' });
  await db.db.updateTable('tasks').set({ sourceFile: 'alpha/tasks/011-example.md' }).where('id', '=', task.id).execute();
  const { file, directory } = folder('cli-resume');
  appendFileSync(file, line(2, 'attempt.started', { provider: 'codex' }) + 'not JSON\n');
  const before = readFileSync(file, 'utf8');
  await worker().poll();
  const runs = await db.db.selectFrom('runs').selectAll().execute();
  expect(runs).toHaveLength(1);
  const run = runs[0]!;
  expect(run).toMatchObject({ taskId: task.id, projectId, origin: 'external', externalRunId: 'cli-resume',
    providerOrder: ['codex', 'claude'], permissionProfile: 'developer', status: 'running' });
  expect(await listRunEvents(db.db, run.id)).toHaveLength(3);
  expect(readdirSync(directory)).toEqual(['events.jsonl']);
  expect(readFileSync(file, 'utf8')).toBe(before);
  appendFileSync(file, line(4, 'provider.switched', { from: 'codex', to: 'claude' }));
  appendFileSync(file, line(5, 'run.finished', { exit_code: 0, final_message: 'Ready', commits: [{ sha: 'abc123', subject: 'Add scan' }] }));
  await worker().poll(); // New worker, same persisted cursor.
  expect((await listRunEvents(db.db, run.id)).map((event) => event.sequence)).toEqual([1, 2, 3, 4, 5]);
  expect(await getRun(db.db, run.id)).toMatchObject({ status: 'succeeded', provider: 'claude', finalMessage: 'Ready', commits: ['abc123 Add scan'] });
  await worker().poll();
  expect(await db.db.selectFrom('runs').selectAll().execute()).toHaveLength(1);
});

it('keeps unmatched historical runs in the project and ends stale runs using the last event time', async () => {
  const { file } = folder('unlinked-old', 'products/other/tasks/099-missing.md');
  utimesSync(file, new Date('2026-12-01'), new Date('2026-12-01'));
  await worker().poll();
  const run = await db.db.selectFrom('runs').selectAll().where('runDirectory', '=', join(workspace, 'docs/.agent-runs/unlinked-old')).executeTakeFirstOrThrow();
  expect(run).toMatchObject({ taskId: null, projectId, status: 'failed' });
  expect(run.failureReason).toMatch(/ended without a final event/i);
  expect(run.lastEventAt?.toISOString()).toBe('2026-12-01T10:00:00.000Z');
});

it('uses a live runner.lock PID, tolerates malformed/dead locks, and uses new events as a liveness fallback', async () => {
  const { file } = folder('lock-live', 'unknown.md');
  utimesSync(file, new Date('2026-12-01'), new Date('2026-12-01'));
  const lock = join(workspace, 'docs/.agent-runs/runner.lock');
  writeFileSync(lock, JSON.stringify({ pid: process.pid }));
  const following = worker();
  await following.poll();
  const run = await db.db.selectFrom('runs').selectAll().where('runDirectory', '=', join(workspace, 'docs/.agent-runs/lock-live')).executeTakeFirstOrThrow();
  expect(run.status).toBe('running');
  writeFileSync(lock, '{broken');
  appendFileSync(file, line(2, 'progress', { text: 'Still working' }));
  await following.poll();
  expect((await getRun(db.db, run.id))?.status).toBe('running');
  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
  try { await following.poll(); } finally { now.mockRestore(); }
  expect((await getRun(db.db, run.id))?.status).toBe('failed');
});

it('ignores a live lock taken after the run started: that runner is writing a newer run', async () => {
  const { file } = folder('lock-newer', 'unknown.md');
  utimesSync(file, new Date('2026-12-01'), new Date('2026-12-01'));
  writeFileSync(join(workspace, 'docs/.agent-runs/runner.lock'), JSON.stringify({ pid: process.pid, started_utc: '2026-12-02T00:00:00+00:00' }));
  await worker().poll();
  const run = await db.db.selectFrom('runs').selectAll().where('externalRunId', '=', 'lock-newer').executeTakeFirstOrThrow();
  expect(run.status).toBe('failed');
  rmSync(join(workspace, 'docs/.agent-runs/runner.lock'));
});

it('warns once about an invalid folder, retries a folder without a complete line, and reads folders in bounded batches', async () => {
  const shared = mkdtempSync(join(tmpdir(), 'backlog-shared-'));
  try {
    // Two imported products of one workspace share its runs folder; the task decides the project.
    const first = (await createProject(db.db, { name: 'Shared A', repositoryPath: shared })).id;
    const second = (await createProject(db.db, { name: 'Shared B', repositoryPath: shared.toUpperCase() })).id;
    const task = await createTask(db.db, { projectId: second, title: 'In B', department: 'product-engineering', role: 'developer' });
    await db.db.updateTable('tasks').set({ sourceFile: 'beta/tasks/001-shared.md' }).where('id', '=', task.id).execute();
    const runs = join(shared, 'docs/.agent-runs');
    const write = (id: string, text: string) => { mkdirSync(join(runs, id), { recursive: true }); writeFileSync(join(runs, id, 'events.jsonl'), text); };
    const started = (task: string) => line(1, 'run.started', { task, workspace: shared.replaceAll('/', '\\'), providers: ['claude'], permissions: {} });
    write('linked', started('products/beta/tasks/001-shared.md'));
    write('unlinked', started('products/beta/tasks/404-none.md'));
    write('bad', line(1, 'progress', { text: 'no start' }));
    write('partial', started('x.md').slice(0, 20));
    for (let index = 0; index < 4; index += 1) write(`old-${index}`, started('products/beta/tasks/404-none.md'));
    setFile({ scanBatchSize: 3 });
    const warnings: string[] = [];
    const following = worker();
    vi.spyOn((following as unknown as { logger: { warn(message: string): void } }).logger, 'warn').mockImplementation((message) => { warnings.push(message); });
    const registered = async () => db.db.selectFrom('runs').select(['externalRunId', 'projectId', 'taskId'])
      .where('projectId', 'in', [first, second]).orderBy('externalRunId').execute();
    await following.poll();
    expect((await registered()).length).toBeLessThanOrEqual(3);
    for (let pass = 0; pass < 6; pass += 1) {
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10_000 * (pass + 1));
      try { await following.poll(); } finally { vi.restoreAllMocks(); }
      vi.spyOn((following as unknown as { logger: { warn(message: string): void } }).logger, 'warn').mockImplementation((message) => { warnings.push(message); });
    }
    const rows = await registered();
    expect(rows.map((row) => row.externalRunId)).toEqual(['linked', 'old-0', 'old-1', 'old-2', 'old-3', 'unlinked']);
    expect(rows.find((row) => row.externalRunId === 'linked')).toMatchObject({ projectId: second, taskId: task.id });
    expect(rows.find((row) => row.externalRunId === 'unlinked')).toMatchObject({ projectId: first, taskId: null });
    expect(warnings.filter((warning) => warning.includes(join(runs, 'bad')))).toHaveLength(1);
    expect(warnings.some((warning) => warning.includes('partial'))).toBe(false);
    // The partial line is completed: the next pass registers it.
    write('partial', started('x.md'));
    for (let pass = 0; pass < 4; pass += 1) {
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 100_000 * (pass + 1));
      try { await following.poll(); } finally { vi.restoreAllMocks(); }
    }
    expect((await registered()).map((row) => row.externalRunId)).toContain('partial');
  } finally {
    setFile({ scanBatchSize: 20 });
    rmSync(shared, { recursive: true, force: true });
  }
});

/** A workspace of its own with one project, so earlier tests' folders do not count. */
async function separateWorkspace(name: string): Promise<{ root: string; runs: string; projectId: string }> {
  const root = mkdtempSync(join(tmpdir(), `backlog-${name}-`));
  const runs = join(root, 'docs/.agent-runs');
  mkdirSync(runs, { recursive: true });
  const id = (await createProject(db.db, { name, repositoryPath: join(root, 'products', name), workspacePath: root })).id;
  return { root, runs, projectId: id };
}
const startedIn = (root: string, task = 'products/x/tasks/001-x.md') =>
  line(1, 'run.started', { task, workspace: root, providers: ['claude'], permissions: {} });
const writeRun = (runs: string, id: string, text: string) => {
  mkdirSync(join(runs, id), { recursive: true });
  writeFileSync(join(runs, id, 'events.jsonl'), text);
};
const externalIds = async (project: string) => (await db.db.selectFrom('runs').select('externalRunId')
  .where('projectId', '=', project).orderBy('externalRunId').execute()).map((row) => row.externalRunId);

it('counts only new folders against the batch size, so a new run is found in the next pass (QA 011, M1)', async () => {
  const { root, runs, projectId: id } = await separateWorkspace('batch');
  try {
    for (let index = 0; index < 9; index += 1) writeRun(runs, `known-${index}`, startedIn(root));
    setFile({ scanBatchSize: 3 });
    const following = worker();
    let now = Date.now();
    const pass = async () => {
      now += 10_000;
      vi.spyOn(Date, 'now').mockReturnValue(now);
      try { await following.poll(); } finally { vi.restoreAllMocks(); }
    };
    for (let index = 0; index < 4; index += 1) await pass();
    expect(await externalIds(id)).toHaveLength(9);
    writeRun(runs, 'new-run', startedIn(root));
    await pass();
    expect(await externalIds(id)).toContain('new-run');
  } finally {
    setFile({});
    rmSync(root, { recursive: true, force: true });
  }
});

it('reads only the newest unread folders before a run start (QA 011, L1)', async () => {
  const { root, runs, projectId: id } = await separateWorkspace('start-scan');
  try {
    for (let index = 0; index < 5; index += 1) {
      writeRun(runs, `run-${index}`, startedIn(root));
      const time = new Date(Date.UTC(2026, 11, 1 + index));
      utimesSync(join(runs, `run-${index}`), time, time);
    }
    const scanner = new ExternalRunsScanner(db.db, () => undefined);
    await scanner.scanRepository(root, { ...DEFAULT_RUN_SETTINGS, startScanLimit: 2 });
    expect(await externalIds(id)).toEqual(['run-3', 'run-4']);
    await scanner.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('reads a folder without an events file again after the retry time (QA 011, L2)', async () => {
  const { root, runs, projectId: id } = await separateWorkspace('late');
  try {
    mkdirSync(join(runs, 'late'));
    utimesSync(join(runs, 'late'), new Date('2026-12-01'), new Date('2026-12-01'));
    const following = worker();
    const warnings: string[] = [];
    vi.spyOn((following as unknown as { logger: { warn(message: string): void } }).logger, 'warn').mockImplementation((message) => { warnings.push(message); });
    await following.poll();
    vi.restoreAllMocks();
    expect(warnings.filter((warning) => warning.includes('late'))).toHaveLength(1);
    writeRun(runs, 'late', startedIn(root));
    await following.poll();
    expect(await externalIds(id)).toEqual([]);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + DEFAULT_RUN_SETTINGS.folderRetryMs + DEFAULT_RUN_SETTINGS.scanIntervalMs);
    try { await following.poll(); } finally { vi.restoreAllMocks(); }
    expect(await externalIds(id)).toEqual(['late']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('follows an external run again when events arrive after it ended without a final event (QA 011, L3)', async () => {
  const { root, runs, projectId: id } = await separateWorkspace('quiet');
  try {
    writeRun(runs, 'quiet', startedIn(root));
    const file = join(runs, 'quiet', 'events.jsonl');
    utimesSync(file, new Date('2026-12-01'), new Date('2026-12-01'));
    const following = worker();
    await following.poll();
    const run = await db.db.selectFrom('runs').selectAll().where('projectId', '=', id).executeTakeFirstOrThrow();
    expect(run).toMatchObject({ status: 'failed', endedWithoutFinalEvent: true });
    appendFileSync(file, line(2, 'progress', { provider: 'claude', text: 'Back again' }));
    await following.poll();
    expect(await getRun(db.db, run.id)).toMatchObject({ status: 'running', finishedAt: null, failureReason: null, endedWithoutFinalEvent: false });
    appendFileSync(file, line(3, 'run.finished', { exit_code: 0, final_message: 'Done late', commits: [] }));
    await following.poll();
    expect(await getRun(db.db, run.id)).toMatchObject({ status: 'succeeded', finalMessage: 'Done late' });
    expect((await listRunEvents(db.db, run.id)).map((event) => event.sequence)).toEqual([1, 2, 3]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
