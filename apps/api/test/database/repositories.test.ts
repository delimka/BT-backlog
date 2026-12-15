import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApproval, decideApproval, listPendingApprovals } from '../../src/approvals/approvals.repository';
import { migrateToLatest } from '../../src/database/migrator';
import type { Project, Task } from '../../src/database/schema';
import { getHandoff, saveHandoff } from '../../src/handoffs/handoffs.repository';
import {
  cancelProject,
  createProject,
  getProject,
  listProjects,
  updateProject,
} from '../../src/projects/projects.repository';
import { appendRunEvent, createRun, finishRun, getRun, listRunEvents } from '../../src/runs/runs.repository';
import {
  cancelTask,
  createTask,
  findTaskBySourceFile,
  getTask,
  listTasks,
  moveTask,
  updateTask,
} from '../../src/tasks/tasks.repository';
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
    expect((await listTasks(testDb.db, { projectId: other.id })).map((item) => item.title)).toEqual(['First', 'Second', 'Third']);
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

describe('project changes', () => {
  it('updates a project and returns undefined for an unknown id', async () => {
    const created = await createProject(testDb.db, { name: 'Rename me', repositoryPath: 'C:/dev/old' });
    const updated = await updateProject(testDb.db, created.id, { name: 'Renamed' });
    expect(updated).toMatchObject({ id: created.id, name: 'Renamed', repositoryPath: 'C:/dev/old' });
    expect(await updateProject(testDb.db, created.id, {})).toEqual(updated);
    expect(await updateProject(testDb.db, '999999999', { name: 'Nobody' })).toBeUndefined();
  });

  it('cancels a project once and keeps the first cancellation time', async () => {
    const created = await createProject(testDb.db, { name: 'Cancel me', repositoryPath: 'C:/dev/cancel' });
    expect(created.cancelledAt).toBeNull();
    const first = await cancelProject(testDb.db, created.id);
    expect(first?.cancelledAt).toBeInstanceOf(Date);
    const second = await cancelProject(testDb.db, created.id);
    expect(second?.cancelledAt).toEqual(first?.cancelledAt);
    expect(await cancelProject(testDb.db, '999999999')).toBeUndefined();
  });
});

describe('task changes', () => {
  async function projectWithTasks(name: string, titles: string[]): Promise<{ id: string; tasks: Task[] }> {
    const created = await createProject(testDb.db, { name, repositoryPath: `C:/dev/${name}` });
    const tasks = [];
    for (const title of titles) {
      tasks.push(await createTask(testDb.db, { projectId: created.id, title, department: 'management', role: 'cto' }));
    }
    return { id: created.id, tasks };
  }

  it('filters tasks by project, status and role together', async () => {
    const { id, tasks } = await projectWithTasks('filters', ['A', 'B', 'C']);
    await updateTask(testDb.db, tasks[1]!.id, { status: 'review' });
    await updateTask(testDb.db, tasks[2]!.id, { status: 'review', department: 'finance', role: 'finance' });
    const titles = async (filter: Parameters<typeof listTasks>[1]) =>
      (await listTasks(testDb.db, filter)).map((item) => item.title);
    expect(await titles({ projectId: id })).toEqual(['A', 'B', 'C']);
    expect(await titles({ projectId: id, status: 'review' })).toEqual(['B', 'C']);
    expect(await titles({ projectId: id, status: 'review', role: 'cto' })).toEqual(['B']);
    expect(await titles({ projectId: id, role: 'finance' })).toEqual(['C']);
  });

  it('records the status change time only when the status changes', async () => {
    const { tasks } = await projectWithTasks('status-time', ['A']);
    const created = tasks[0]!;
    const retitled = await updateTask(testDb.db, created.id, { title: 'A2' });
    expect(retitled?.statusChangedAt).toEqual(created.statusChangedAt);
    const cancelled = await cancelTask(testDb.db, created.id);
    expect(cancelled?.status).toBe('cancelled');
    expect(cancelled!.statusChangedAt.getTime()).toBeGreaterThan(created.statusChangedAt.getTime());
    expect(await cancelTask(testDb.db, '999999999')).toBeUndefined();
  });

  it('keeps positions unique and contiguous over several moves', async () => {
    const { tasks } = await projectWithTasks('moves', ['A', 'B', 'C', 'D', 'E']);
    const [a, b, , d, e] = tasks;
    const order = (result: Awaited<ReturnType<typeof moveTask>>) => {
      if (result.outcome !== 'moved') throw new Error(`unexpected ${result.outcome}`);
      expect(result.tasks.map((item) => item.position)).toEqual([0, 1, 2, 3, 4]);
      return result.tasks.map((item) => item.title).join('');
    };
    expect(order(await moveTask(testDb.db, a!.id, 3))).toBe('BCDAE');
    expect(order(await moveTask(testDb.db, e!.id, 0))).toBe('EBCDA');
    expect(order(await moveTask(testDb.db, b!.id, 4))).toBe('ECDAB');
    expect(order(await moveTask(testDb.db, d!.id, 2))).toBe('ECDAB');
    expect(order(await moveTask(testDb.db, d!.id, 0))).toBe('DECAB');
  });

  it('refuses a position past the end and an unknown task', async () => {
    const { tasks } = await projectWithTasks('move-errors', ['A', 'B']);
    expect(await moveTask(testDb.db, tasks[0]!.id, 2)).toEqual({ outcome: 'out_of_range', lastPosition: 1 });
    expect(await moveTask(testDb.db, '999999999', 0)).toEqual({ outcome: 'not_found' });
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
