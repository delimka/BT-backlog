import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrateToLatest } from '../../src/database/migrator';
import { getHandoff, listHandoffHistory, saveHandoff } from '../../src/handoffs/handoffs.repository';
import { parseTaskFile } from '../../src/import/task-file';
import { digest, readRunTaskFile, taskFileText } from '../../src/runs/run-task-file';
import { createProject } from '../../src/projects/projects.repository';
import { getRun, listRunEvents, recordTaskFile, startRun } from '../../src/runs/runs.repository';
import { RunsWorker } from '../../src/runs/runs.worker';
import { createTask, getTask } from '../../src/tasks/tasks.repository';
import { createTestDatabase, requireTestDatabase, type TestDatabase } from '../support/test-database';
import { testSettings } from '../support/test-settings';

// The worker reading an events file it did not start (as after an API restart). Needs the Docker database.
let testDb: TestDatabase;
let folder: string;
let projectId: string;

const line = (seq: number, type: string, fields: Record<string, unknown> = {}) =>
  JSON.stringify({ schema: 'bt-run-events/1', seq, time: '2026-12-15T10:00:00+00:00', type, ...fields }) + '\n';

async function runWithFile(title: string, eventsFile: string, taskFile = join(folder, 'missing-task.md'), taskId?: string): Promise<string> {
  const task = taskId === undefined
    ? await createTask(testDb.db, { projectId, title, department: 'product-engineering', role: 'developer' })
    : { id: taskId };
  const started = await startRun(testDb.db, {
    taskId: task.id,
    startProvider: 'claude',
    permissionProfile: 'runtime default',
    quotaThreshold: 85,
    quotaThresholdSource: 'app',
    runDirectory: folder,
    eventsFile,
    logFile: join(folder, 'missing.log'),
    taskFile,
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
  new RunsWorker(testDb.db, { runtimeEntry: null }, testSettings(testDb.db));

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
    expect((await getTask(testDb.db, run!.taskId!))?.status).toBe('review');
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

describe('handoff round trip (task 008)', () => {
  const agentHandoff = (done: string, next = 'Write the UI') =>
    `## Handoff\n\n- **Done:** ${done}\n- **In progress:**\n- **Next steps:** ${next}\n  after review\n` +
    '- **How to verify:** `pnpm check`\n- **Open questions / blockers:**\n- **Last updated:** 2026-12-15 by claude\n';
  const DAMAGED =
    'The task file\'s handoff is malformed (labels missing: "Done", "In progress", "Next steps", "How to verify", ' +
    '"Open questions / blockers"; 1 entry has no template label); the handoff was not stored and the previous one is kept.';
  const replaceHandoff = (text: string, section: string) => text.slice(0, text.lastIndexOf('## Handoff')) + section;

  async function exportedTask(title: string) {
    const created = await createTask(testDb.db, {
      projectId,
      title,
      department: 'product-engineering',
      role: 'developer',
      description: 'Why.\n\n## Notes\n\n- keep\n  - nested',
      acceptanceCriteria: '- [x] Stored\n- [ ] Shown',
    });
    await saveHandoff(testDb.db, created.id, {
      done: 'Model\n\n- abc123 schema',
      inProgress: 'API',
      nextSteps: '',
      howToVerify: 'pnpm test',
      openQuestions: 'Which page?',
      updatedBy: 'import',
    });
    const task = (await getTask(testDb.db, created.id))!;
    return { task, text: taskFileText(task, 'claude', await getHandoff(testDb.db, task.id)) };
  }

  it('database to task.md to database keeps description, criteria with checked state and handoff', async () => {
    const { task, text } = await exportedTask('Round trip');
    const parsed = parseTaskFile(text);
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.task).toMatchObject({ title: task.title, description: task.description, acceptanceCriteria: task.acceptanceCriteria });
    const stored = (await getHandoff(testDb.db, task.id))!;
    expect(readRunTaskFile(text)).toEqual({
      handoff: { done: stored.done, inProgress: stored.inProgress, nextSteps: stored.nextSteps, howToVerify: stored.howToVerify, openQuestions: stored.openQuestions },
      status: 'in_progress',
      warnings: [],
    });
  });

  it('stores a changed handoff once the file is stable, keeps the previous one as history, refuses a damaged one', async () => {
    const { task, text } = await exportedTask('Checkpoints');
    const taskFile = join(folder, 'checkpoints-task.md');
    const events = join(folder, 'checkpoints.jsonl');
    writeFileSync(taskFile, text);
    writeFileSync(events, line(1, 'run.started') + line(2, 'attempt.started', { provider: 'codex', attempt: 1 }));
    const runId = await runWithFile('', events, taskFile, task.id);
    await recordTaskFile(testDb.db, runId, digest(text));
    const shared = worker();

    // The exported file itself is not a change.
    await shared.poll();
    expect((await getHandoff(testDb.db, task.id))?.updatedBy).toBe('import');

    writeFileSync(taskFile, replaceHandoff(text, agentHandoff('Model and API')));
    await shared.poll(); // First sight: the agent may still be writing.
    expect((await getHandoff(testDb.db, task.id))?.done).toBe('Model\n\n- abc123 schema');
    await shared.poll();
    expect(await getHandoff(testDb.db, task.id)).toMatchObject({
      done: 'Model and API',
      inProgress: '',
      nextSteps: 'Write the UI\nafter review',
      howToVerify: '`pnpm check`',
      openQuestions: '',
      updatedBy: 'codex',
    });
    const history = await listHandoffHistory(testDb.db, task.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ done: 'Model\n\n- abc123 schema', inProgress: 'API', updatedBy: 'import' });

    // A damaged section is not stored; the run shows why. Reading it again adds no second warning.
    writeFileSync(taskFile, replaceHandoff(text, '## Handoff\n\nRewrote it all as prose.\n'));
    await shared.poll();
    await shared.poll();
    await shared.poll();
    expect((await getHandoff(testDb.db, task.id))?.done).toBe('Model and API');
    expect((await getRun(testDb.db, runId))?.warnings).toEqual([
      DAMAGED,
    ]);
    expect(await listHandoffHistory(testDb.db, task.id)).toHaveLength(1);

    // The end: the last file is read at once; an invalid status is ignored with a warning, a valid one applies.
    writeFileSync(taskFile, replaceHandoff(text, agentHandoff('Everything', '')).replace('status: in_progress', 'status: review'));
    appendFileSync(events, line(3, 'run.finished', { exit_code: 0, status: 'shipped-ish', final_message: 'Done', commits: [] }));
    await worker().poll();
    const run = await getRun(testDb.db, runId);
    expect(run?.status).toBe('succeeded');
    expect(run?.warnings).toEqual([
      DAMAGED,
      'The status "shipped-ish" written for the task is not a valid status and was ignored.',
    ]);
    expect((await getTask(testDb.db, task.id))?.status).toBe('review');
    expect((await getHandoff(testDb.db, task.id))?.done).toBe('Everything');
    expect(await listHandoffHistory(testDb.db, task.id)).toHaveLength(2);
  });

  it('keeps a stored handoff with spaces and tabs at line ends when only the status line of its file changes', async () => {
    // QA 008 L3: the export dropped spaces and tabs at line ends and the parser kept them, so the first rewrite of
    // the file (the runtime's status line) stored the same handoff again with a history row.
    const created = await createTask(testDb.db, { projectId, title: 'Line ends', department: 'product-engineering', role: 'developer' });
    await saveHandoff(testDb.db, created.id, {
      done: 'Model  \n\n- abc123 schema\t',
      inProgress: 'API \t',
      nextSteps: 'First\t \nthen second  ',
      howToVerify: 'pnpm test',
      openQuestions: '',
      updatedBy: 'import',
    });
    const task = (await getTask(testDb.db, created.id))!;
    const text = taskFileText(task, 'claude', await getHandoff(testDb.db, task.id));
    const taskFile = join(folder, 'line-ends-task.md');
    const events = join(folder, 'line-ends.jsonl');
    writeFileSync(taskFile, text);
    writeFileSync(events, line(1, 'run.started') + line(2, 'attempt.started', { provider: 'codex', attempt: 1 }));
    const runId = await runWithFile('', events, taskFile, task.id);
    await recordTaskFile(testDb.db, runId, digest(text));
    const shared = worker();

    writeFileSync(taskFile, text.replace('provider: claude', 'provider: codex').replace('status: in_progress', 'status: waiting_for_quota'));
    await shared.poll();
    await shared.poll();

    expect(await getHandoff(testDb.db, task.id)).toMatchObject({ done: 'Model  \n\n- abc123 schema\t', updatedBy: 'import' });
    expect(await listHandoffHistory(testDb.db, task.id)).toEqual([]);
    expect((await getRun(testDb.db, runId))?.warnings).toEqual([]);
  });

  it('never stores an emptied handoff over a stored one, and says so', async () => {
    const { task, text } = await exportedTask('Emptied');
    const taskFile = join(folder, 'emptied-task.md');
    const events = join(folder, 'emptied.jsonl');
    const emptied = text.slice(0, text.lastIndexOf('## Handoff')) +
      '## Handoff\n\n- **Done:**\n- **In progress:**\n- **Next steps:**\n- **How to verify:**\n- **Open questions / blockers:**\n';
    writeFileSync(taskFile, emptied);
    writeFileSync(events, line(1, 'run.started') + line(2, 'run.finished', { exit_code: 0, status: 'review', commits: [] }));
    const runId = await runWithFile('', events, taskFile, task.id);
    await recordTaskFile(testDb.db, runId, digest(text));
    await worker().poll();
    expect((await getHandoff(testDb.db, task.id))?.inProgress).toBe('API');
    expect((await getRun(testDb.db, runId))?.warnings).toEqual([
      "The task file's handoff is empty; the handoff was not stored and the previous one is kept.",
    ]);
  });
});
