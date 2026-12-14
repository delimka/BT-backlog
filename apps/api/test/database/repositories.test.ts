import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApproval, decideApproval, listPendingApprovals } from '../../src/approvals/approvals.repository';
import { migrateToLatest } from '../../src/database/migrator';
import type { Project, Task } from '../../src/database/schema';
import { getHandoff, saveHandoff } from '../../src/handoffs/handoffs.repository';
import { createProject, getProject, listProjects } from '../../src/projects/projects.repository';
import { appendRunEvent, createRun, finishRun, getRun, listRunEvents } from '../../src/runs/runs.repository';
import { createTask, findTaskBySourceFile, getTask, listTasks } from '../../src/tasks/tasks.repository';
import { createTestDatabase, requireTestDatabase, type TestDatabase } from '../support/test-database';

// Repository functions against a real, freshly migrated PostgreSQL database.
let testDb: TestDatabase;
let project: Project;
let task: Task;

beforeAll(async () => {
  testDb = await createTestDatabase(await requireTestDatabase(__dirname));
  await migrateToLatest(testDb.db);
  project = await createProject(testDb.db, { name: 'Backlog', repositoryPath: 'C:/dev/bt-backlog' });
  task = await createTask(testDb.db, { projectId: project.id, title: 'Model', department: 'product-engineering', role: 'developer' });
});

afterAll(async () => {
  await testDb?.drop();
});

describe('projects', () => {
  it('creates, reads and lists projects', async () => {
    expect(project).toMatchObject({ name: 'Backlog', repositoryPath: 'C:/dev/bt-backlog' });
    expect(typeof project.id).toBe('string');
    expect(project.createdAt).toBeInstanceOf(Date);
    expect(await getProject(testDb.db, project.id)).toEqual(project);
    await createProject(testDb.db, { name: 'Another', repositoryPath: 'C:/dev/another' });
    expect((await listProjects(testDb.db)).map((item) => item.name)).toEqual(['Another', 'Backlog']);
  });

  it('rejects a second project with the same name', async () => {
    await expect(createProject(testDb.db, { name: 'Backlog', repositoryPath: 'C:/dev/x' })).rejects.toThrow(
      /projects_name_key/,
    );
  });
});

describe('tasks', () => {
  it('stores defaults for a new task', () => {
    expect(task).toMatchObject({
      title: 'Model',
      description: '',
      acceptanceCriteria: '',
      department: 'product-engineering',
      role: 'developer',
      priority: 'medium',
      status: 'todo',
      position: 0,
      sourceFile: null,
    });
  });

  it('appends tasks at the end of their project and lists them in order', async () => {
    const other = await createProject(testDb.db, { name: 'Ordering', repositoryPath: 'C:/dev/ordering' });
    const created = [];
    for (const title of ['First', 'Second', 'Third']) {
      created.push(await createTask(testDb.db, { projectId: other.id, title, department: 'finance', role: 'finance' }));
    }
    expect(created.map((item) => item.position)).toEqual([0, 1, 2]);
    expect((await listTasks(testDb.db, other.id)).map((item) => item.title)).toEqual(['First', 'Second', 'Third']);
  });

  it('gives concurrent creates in one project distinct positions', async () => {
    const other = await createProject(testDb.db, { name: 'Concurrent', repositoryPath: 'C:/dev/concurrent' });
    const created = await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        createTask(testDb.db, { projectId: other.id, title: `T${index}`, department: 'management', role: 'cto' }),
      ),
    );
    expect(created.map((item) => item.position).sort()).toEqual([0, 1, 2, 3, 4]);
  });

  it('finds an imported task by its source file', async () => {
    const imported = await createTask(testDb.db, {
      projectId: project.id,
      title: 'Imported',
      department: 'documents-legal',
      role: 'legal',
      status: 'done',
      priority: 'low',
      acceptanceCriteria: '- [x] Checked\n- [ ] Open',
      sourceFile: 'products/backlog-app/tasks/002-data-model.md',
    });
    expect(await findTaskBySourceFile(testDb.db, 'products/backlog-app/tasks/002-data-model.md')).toEqual(imported);
    expect(await getTask(testDb.db, imported.id)).toEqual(imported);
    expect(await findTaskBySourceFile(testDb.db, 'missing.md')).toBeUndefined();
  });

  it('rejects a role outside the task department', async () => {
    await expect(
      // The types allow any known role in any department; the database checks the pair.
      createTask(testDb.db, { projectId: project.id, title: 'Wrong', department: 'finance', role: 'developer' }),
    ).rejects.toThrow(/tasks_role_in_department/);
  });
});

describe('handoffs', () => {
  const handoff = {
    done: 'Schema',
    inProgress: '',
    nextSteps: 'API',
    howToVerify: 'pnpm test',
    openQuestions: 'none',
    updatedBy: 'claude',
  };

  it('saves a handoff and replaces it on the next save', async () => {
    expect(await getHandoff(testDb.db, task.id)).toBeUndefined();
    const first = await saveHandoff(testDb.db, task.id, handoff);
    expect(first).toMatchObject({ taskId: task.id, ...handoff });
    const second = await saveHandoff(testDb.db, task.id, { ...handoff, done: 'Schema and tests', updatedBy: 'codex' });
    expect(second).toMatchObject({ done: 'Schema and tests', updatedBy: 'codex' });
    expect(second.updatedAt.getTime()).toBeGreaterThanOrEqual(first.updatedAt.getTime());
    expect(await getHandoff(testDb.db, task.id)).toEqual(second);
  });
});

describe('runs', () => {
  it('starts a run with the start provider as the current provider and finishes it once', async () => {
    const run = await createRun(testDb.db, { taskId: task.id, startProvider: 'codex', permissionProfile: 'default' });
    expect(run).toMatchObject({ status: 'running', startProvider: 'codex', provider: 'codex', finishedAt: null, commits: [] });

    const finished = await finishRun(testDb.db, run.id, {
      status: 'succeeded',
      finalMessage: 'Done',
      commits: ['2f4188a', 'a3263ce'],
    });
    expect(finished).toMatchObject({ status: 'succeeded', finalMessage: 'Done', commits: ['2f4188a', 'a3263ce'] });
    expect(finished?.finishedAt).toBeInstanceOf(Date);
    expect(await finishRun(testDb.db, run.id, { status: 'failed', finalMessage: null, commits: [] })).toBeUndefined();
    expect((await getRun(testDb.db, run.id))?.status).toBe('succeeded');
  });

  it('stores the same event only once when a JSONL file is read twice', async () => {
    const run = await createRun(testDb.db, { taskId: task.id, startProvider: 'claude', permissionProfile: 'default' });
    const events = [0, 1, 2].map((sequence) => ({
      runId: run.id,
      sequence,
      schemaVersion: '1',
      type: 'example',
      payload: { sequence, text: 'quoted "value"' },
      eventTime: new Date(Date.UTC(2026, 11, 14, 12, 0, sequence)),
    }));

    const firstRead = [];
    for (const event of events) firstRead.push(await appendRunEvent(testDb.db, event));
    const secondRead = [];
    for (const event of events) secondRead.push(await appendRunEvent(testDb.db, event));

    expect(firstRead).toEqual([true, true, true]);
    expect(secondRead).toEqual([false, false, false]);
    const stored = await listRunEvents(testDb.db, run.id);
    expect(stored).toHaveLength(3);
    expect(stored.map((event) => event.payload)).toEqual(events.map((event) => event.payload));
    expect(stored[2]?.eventTime.toISOString()).toBe('2026-12-14T12:00:02.000Z');
  });
});

describe('approvals', () => {
  it('records a decision once and lists only pending requests', async () => {
    const approval = await createApproval(testDb.db, { taskId: task.id, request: 'Release?', evidence: 'qa/002.md' });
    expect(approval).toMatchObject({ decision: null, comment: null, decidedAt: null, evidence: 'qa/002.md' });
    expect((await listPendingApprovals(testDb.db)).map((item) => item.id)).toEqual([approval.id]);

    const decided = await decideApproval(testDb.db, approval.id, 'approved', 'Tests pass');
    expect(decided).toMatchObject({ decision: 'approved', comment: 'Tests pass' });
    expect(decided?.decidedAt).toBeInstanceOf(Date);
    expect(await decideApproval(testDb.db, approval.id, 'rejected', 'Changed my mind')).toBeUndefined();
    expect(await listPendingApprovals(testDb.db)).toEqual([]);
  });

  it('rejects a decision with an empty comment', async () => {
    const approval = await createApproval(testDb.db, { taskId: task.id, request: 'Spend?' });
    await expect(decideApproval(testDb.db, approval.id, 'rejected', ' ')).rejects.toThrow(/approvals_decision_complete/);
  });
});
