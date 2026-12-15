import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrateToLatest } from '../../src/database/migrator';
import { createProject } from '../../src/projects/projects.repository';
import { getRun, listRunEvents, startRun } from '../../src/runs/runs.repository';
import { RunsWorker } from '../../src/runs/runs.worker';
import { createTask, getTask } from '../../src/tasks/tasks.repository';
import { createTestDatabase, requireTestDatabase, type TestDatabase } from '../support/test-database';

// The worker reading an events file it did not start (as after an API restart). Needs the Docker database.
let testDb: TestDatabase;
let folder: string;
let projectId: string;

const line = (seq: number, type: string, fields: Record<string, unknown> = {}) =>
  JSON.stringify({ schema: 'bt-run-events/1', seq, time: '2026-12-15T10:00:00+00:00', type, ...fields }) + '\n';

async function runWithFile(title: string, eventsFile: string): Promise<string> {
  const task = await createTask(testDb.db, { projectId, title, department: 'product-engineering', role: 'developer' });
  const started = await startRun(testDb.db, {
    taskId: task.id,
    startProvider: 'claude',
    permissionProfile: 'runtime default',
    runDirectory: folder,
    eventsFile,
    logFile: join(folder, 'missing.log'),
    taskFile: join(folder, 'missing-task.md'),
  });
  if (started.outcome !== 'started') throw new Error(started.outcome);
  return started.run.id;
}

beforeAll(async () => {
  testDb = await createTestDatabase(await requireTestDatabase(__dirname));
  await migrateToLatest(testDb.db);
  folder = mkdtempSync(join(tmpdir(), 'backlog worker '));
  projectId = (await createProject(testDb.db, { name: 'Worker', repositoryPath: folder })).id;
});

afterAll(async () => {
  await testDb?.drop();
  rmSync(folder, { recursive: true, force: true });
});

const worker = () =>
  new RunsWorker(testDb.db, { runtimeEntry: null, profile: null, timeoutSeconds: 60 });

describe('RunsWorker', () => {
  it('resumes from the stored position without gaps or duplicates and finishes on run.finished', async () => {
    const file = join(folder, 'resume.jsonl');
    mkdirSync(folder, { recursive: true });
    writeFileSync(file, line(1, 'run.started') + line(2, 'attempt.started', { provider: 'claude', attempt: 1 }));
    const runId = await runWithFile('Resume', file);
    await worker().poll();
    expect((await listRunEvents(testDb.db, runId)).map((event) => event.sequence)).toEqual([1, 2]);

    // A new worker (an API restart) continues where the first stopped.
    appendFileSync(file, line(3, 'provider.switched', { from: 'claude', to: 'codex' }));
    appendFileSync(file, line(4, 'run.finished', { exit_code: 0, status: 'review', final_message: 'Done', commits: [] }));
    await worker().poll();
    expect((await listRunEvents(testDb.db, runId)).map((event) => event.sequence)).toEqual([1, 2, 3, 4]);
    const run = await getRun(testDb.db, runId);
    expect(run).toMatchObject({ status: 'succeeded', provider: 'codex', finalMessage: 'Done', eventsRead: 4 });
    expect((await getTask(testDb.db, run!.taskId))?.status).toBe('review');
  });

  it('re-reading stored lines duplicates nothing; a rewritten line fails the run', async () => {
    const file = join(folder, 'rewritten.jsonl');
    writeFileSync(file, line(1, 'run.started') + line(2, 'attempt.started', { provider: 'claude', attempt: 1 }));
    const runId = await runWithFile('Rewritten', file);
    await worker().poll();
    // Back to the start, as if the position had been lost: the same lines are skipped.
    await testDb.db.updateTable('runs').set({ eventsOffset: '0', eventsRead: 0 }).where('id', '=', runId).execute();
    await worker().poll();
    expect(await listRunEvents(testDb.db, runId)).toHaveLength(2);
    expect((await getRun(testDb.db, runId))?.status).toBe('running');

    writeFileSync(file, line(1, 'run.started') + line(2, 'attempt.started', { provider: 'codex', attempt: 1 }));
    await testDb.db.updateTable('runs').set({ eventsOffset: '0', eventsRead: 0 }).where('id', '=', runId).execute();
    await worker().poll();
    const run = await getRun(testDb.db, runId);
    expect(run?.status).toBe('failed');
    expect(run?.failureReason).toMatch(/Events 2 differ/);
  });
});
