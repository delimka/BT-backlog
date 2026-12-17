import type { INestApplication } from '@nestjs/common';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { saveHandoff } from '../../src/handoffs/handoffs.repository';
import { startServer } from '../../src/server';
import { requireTestDatabase } from '../support/test-database';
import { startTestApi, type TestApi } from '../support/test-api';

// Task endpoints against a fresh, migrated test database (needs the Docker database).
let api: TestApi;
let projectId: string;

interface TaskBody {
  id: string;
  projectId: string;
  title: string;
  description: string;
  acceptanceCriteria: string;
  department: string;
  role: string;
  priority: string;
  status: string;
  position: number;
  sourceFile: string | null;
  statusChangedAt: string;
  createdAt: string;
  updatedAt: string;
}

async function createProject(name: string): Promise<string> {
  const response = await api.request('POST', '/projects', { name, repositoryPath: `C:/dev/${name}` });
  expect(response.status).toBe(201);
  return (response.body as { id: string }).id;
}

async function createTask(fields: Record<string, unknown>): Promise<TaskBody> {
  const response = await api.request('POST', '/tasks', { projectId, role: 'developer', ...fields });
  expect(response.status).toBe(201);
  return response.body as TaskBody;
}

beforeAll(async () => {
  api = await startTestApi(__dirname);
  projectId = await createProject('Tasks');
});

afterAll(async () => {
  await api?.close();
});

describe('POST /tasks', () => {
  it('creates a task at the end of its project with the department of its role', async () => {
    const first = await createTask({ title: ' Build the API ' });
    expect(first).toMatchObject({
      projectId,
      title: 'Build the API',
      description: '',
      acceptanceCriteria: '',
      department: 'product-engineering',
      role: 'developer',
      priority: 'medium',
      status: 'todo',
      sourceFile: null,
    });
    const second = await createTask({
      title: 'Draft the contract',
      role: 'legal',
      priority: 'high',
      status: 'review',
      description: 'For the first client',
      acceptanceCriteria: '- [ ] Reviewed',
    });
    expect(second).toMatchObject({ department: 'documents-legal', priority: 'high', status: 'review' });
    expect(second.position).toBe(first.position + 1);
  });

  it.each([
    [{ projectId: '1', role: 'developer' }, 'title', 'title is required'],
    [{ projectId: '1', role: 'developer', title: '  ' }, 'title', 'title must not be empty'],
    [{ projectId: '1', title: 'T' }, 'role', 'role is required'],
    [{ projectId: '1', title: 'T', role: 'boss' }, 'role', /^role must be one of: cto, designer, developer/],
    [{ projectId: '1', title: 'T', role: 'developer', status: 'started' }, 'status', /^status must be one of: todo, /],
    [{ projectId: '1', title: 'T', role: 'developer', priority: 'urgent' }, 'priority', 'priority must be one of: high, medium, low'],
    [{ title: 'T', role: 'developer' }, 'projectId', 'projectId is required'],
    [{ projectId: 1, title: 'T', role: 'developer' }, 'projectId', /^projectId must be an id/],
    [{ projectId: '1', title: 'T', role: 'developer', department: 'finance' }, 'department', 'department is set from role'],
    [{ projectId: '1', title: 'T', role: 'developer', position: 0 }, 'position', 'position is changed by POST /tasks/:id/move'],
    [{ projectId: '1', title: 'T', role: 'developer', sourceFile: 'a.md' }, 'sourceFile', 'sourceFile is set only by the markdown import'],
    [{ projectId: '1', title: 't'.repeat(301), role: 'developer' }, 'title', 'title must be at most 300 characters'],
    [{ projectId: '1', title: 'T', role: 'developer', description: 'a\u0000' }, 'description', 'description must not contain a NUL character'],
    [{ projectId: '1', title: 'T', role: 'developer', acceptanceCriteria: 'c'.repeat(20001) }, 'acceptanceCriteria', 'acceptanceCriteria must be at most 20000 characters'],
  ])('answers 400 naming the field for %j', async (body, field, message) => {
    const response = await api.request('POST', '/tasks', body);
    expect(response.status).toBe(400);
    const { message: actual, ...rest } = response.body as { message: string };
    expect(rest).toEqual({ statusCode: 400, error: 'Bad Request', field });
    expect(actual).toMatch(message);
  });

  it('answers 404 for an unknown project', async () => {
    const response = await api.request('POST', '/tasks', { projectId: '999999999', title: 'T', role: 'developer' });
    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ message: 'Project 999999999 not found' });
  });
});

describe('GET /tasks', () => {
  let otherProjectId: string;
  let titles: (query: string) => Promise<string[]>;

  beforeAll(async () => {
    otherProjectId = await createProject('Filters');
    const add = async (title: string, role: string, status: string) => {
      const response = await api.request('POST', '/tasks', { projectId: otherProjectId, title, role, status });
      expect(response.status).toBe(201);
    };
    await add('Plan', 'cto', 'todo');
    await add('Code', 'developer', 'in_progress');
    await add('Test', 'qa-engineer', 'in_progress');
    await add('Ship', 'developer', 'todo');
    titles = async (query) => {
      const response = await api.request('GET', `/tasks?${query}`);
      expect(response.status).toBe(200);
      return (response.body as TaskBody[]).map((task) => task.title);
    };
  });

  it('filters by project, status and role, in position order', async () => {
    expect(await titles(`projectId=${otherProjectId}`)).toEqual(['Plan', 'Code', 'Test', 'Ship']);
    expect(await titles(`projectId=${otherProjectId}&status=in_progress`)).toEqual(['Code', 'Test']);
    expect(await titles(`projectId=${otherProjectId}&role=developer`)).toEqual(['Code', 'Ship']);
    expect(await titles(`projectId=${otherProjectId}&role=developer&status=todo`)).toEqual(['Ship']);
  });

  it('lists tasks of every project without a project filter', async () => {
    const all = await titles('role=cto');
    expect(all).toContain('Plan');
    const everything = await api.request('GET', '/tasks');
    const projects = new Set((everything.body as TaskBody[]).map((task) => task.projectId));
    expect(projects).toEqual(new Set([projectId, otherProjectId]));
  });

  it.each([
    ['status=started', 'status'],
    ['role=boss', 'role'],
    ['projectId=abc', 'projectId'],
    ['status=todo&status=done', 'status'],
    ['sort=title', 'sort'],
  ])('answers 400 naming the field for ?%s', async (query, field) => {
    const response = await api.request('GET', `/tasks?${query}`);
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ statusCode: 400, field });
  });

  it('answers 404 for an unknown project filter', async () => {
    expect((await api.request('GET', '/tasks?projectId=999999999')).status).toBe(404);
  });
});

describe('GET /tasks/:id', () => {
  it('reads one task', async () => {
    const task = await createTask({ title: 'Read me' });
    const response = await api.request('GET', `/tasks/${task.id}`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual(task);
  });

  it.each(['999999999', 'abc', '-1'])('answers 404 for id %s', async (id) => {
    const response = await api.request('GET', `/tasks/${id}`);
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ statusCode: 404, error: 'Not Found', message: `Task ${id} not found` });
  });
});

describe('PATCH /tasks/:id', () => {
  it('changes the given fields and moves the department with the role', async () => {
    const task = await createTask({ title: 'Edit me' });
    const response = await api.request('PATCH', `/tasks/${task.id}`, {
      title: 'Edited',
      description: 'More detail',
      acceptanceCriteria: '- [ ] Done',
      role: 'finance',
      priority: 'low',
    });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: task.id,
      title: 'Edited',
      description: 'More detail',
      acceptanceCriteria: '- [ ] Done',
      department: 'finance',
      role: 'finance',
      priority: 'low',
      status: 'todo',
      position: task.position,
    });
  });

  it('records the time of a status change and keeps it when other fields change', async () => {
    const task = await createTask({ title: 'Status time' });
    const retitled = (await api.request('PATCH', `/tasks/${task.id}`, { title: 'Status time 2' })).body as TaskBody;
    expect(retitled.statusChangedAt).toBe(task.statusChangedAt);
    expect(Date.parse(retitled.updatedAt)).toBeGreaterThan(Date.parse(task.updatedAt));

    const started = (await api.request('PATCH', `/tasks/${task.id}`, { status: 'in_progress' })).body as TaskBody;
    expect(started.status).toBe('in_progress');
    expect(Date.parse(started.statusChangedAt)).toBeGreaterThan(Date.parse(task.statusChangedAt));
  });

  it.each([
    [{ title: '' }, 'title'],
    [{ status: 'finished' }, 'status'],
    [{ role: 'boss' }, 'role'],
    [{ priority: 1 }, 'priority'],
    [{ projectId: '1' }, 'projectId'],
    [{ position: 1 }, 'position'],
    [{ statusChangedAt: '2026-01-01T00:00:00Z' }, 'statusChangedAt'],
  ])('answers 400 naming the field for %j', async (body, field) => {
    const task = await createTask({ title: 'Invalid edit' });
    const response = await api.request('PATCH', `/tasks/${task.id}`, body);
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ statusCode: 400, field });
    expect((await api.request('GET', `/tasks/${task.id}`)).body).toEqual(task);
  });

  it('answers 404 for an unknown id', async () => {
    expect((await api.request('PATCH', '/tasks/999999999', { title: 'Nobody' })).status).toBe(404);
    expect((await api.request('PATCH', '/tasks/abc', { title: 'Nobody' })).status).toBe(404);
  });
});

describe('POST /tasks/:id/cancel', () => {
  it('sets the status to cancelled and records when', async () => {
    const task = await createTask({ title: 'Cancel me' });
    const response = await api.request('POST', `/tasks/${task.id}/cancel`);
    expect(response.status).toBe(200);
    const cancelled = response.body as TaskBody;
    expect(cancelled.status).toBe('cancelled');
    expect(Date.parse(cancelled.statusChangedAt)).toBeGreaterThan(Date.parse(task.statusChangedAt));
  });

  it('answers 404 for an unknown id', async () => {
    expect((await api.request('POST', '/tasks/999999999/cancel')).status).toBe(404);
  });
});

describe('POST /tasks/:id/move', () => {
  let moveProjectId: string;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    moveProjectId = await createProject('Moves');
    for (const title of ['A', 'B', 'C', 'D', 'E', 'F']) {
      const response = await api.request('POST', '/tasks', { projectId: moveProjectId, title, role: 'designer' });
      ids[title] = (response.body as TaskBody).id;
    }
  });

  async function move(title: string, position: number): Promise<string> {
    const response = await api.request('POST', `/tasks/${ids[title]}/move`, { position });
    expect(response.status).toBe(200);
    const tasks = response.body as TaskBody[];
    expect(tasks.map((task) => task.position)).toEqual([0, 1, 2, 3, 4, 5]);
    return tasks.map((task) => task.title).join('');
  }

  it('keeps positions unique and contiguous over a sequence of moves', async () => {
    expect(await move('A', 5)).toBe('BCDEFA');
    expect(await move('F', 0)).toBe('FBCDEA');
    expect(await move('C', 3)).toBe('FBDCEA');
    expect(await move('A', 1)).toBe('FABDCE');
    expect(await move('E', 2)).toBe('FAEBDC');
    expect(await move('B', 3)).toBe('FAEBDC');

    const listed = await api.request('GET', `/tasks?projectId=${moveProjectId}`);
    expect((listed.body as TaskBody[]).map((task) => task.title).join('')).toBe('FAEBDC');
  });

  it('keeps other projects unchanged', async () => {
    const before = await api.request('GET', `/tasks?projectId=${projectId}`);
    await move('D', 0);
    expect((await api.request('GET', `/tasks?projectId=${projectId}`)).body).toEqual(before.body);
  });

  it.each([
    [{ position: 6 }, 'position must be between 0 and 5'],
    [{ position: -1 }, 'position must be a whole number of 0 or more'],
    [{ position: 1.5 }, 'position must be a whole number of 0 or more'],
    [{ position: '1' }, 'position must be a whole number of 0 or more'],
    [{}, 'position is required'],
  ])('answers 400 naming position for %j', async (body, message) => {
    const response = await api.request('POST', `/tasks/${ids.A}/move`, body);
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ statusCode: 400, error: 'Bad Request', message, field: 'position' });
  });

  it('answers 404 for an unknown id', async () => {
    expect((await api.request('POST', '/tasks/999999999/move', { position: 0 })).status).toBe(404);
  });
});

describe('errors', () => {
  it('answers 500 without a stack trace or database details when the database fails', async () => {
    const config = await requireTestDatabase(__dirname);
    const app: INestApplication = await startServer(
      { ...config, port: 0, database: { ...config.database, password: `${config.database.password}-wrong` } },
      { logLevel: 'silent' },
    );
    try {
      const { port } = (app.getHttpServer() as { address(): AddressInfo }).address();
      const response = await fetch(`http://127.0.0.1:${port}/tasks`, { signal: AbortSignal.timeout(5000) });
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ statusCode: 500, message: 'Internal server error' });
    } finally {
      await app.close();
    }
  });
});

describe('GET /tasks/:id/handoff', () => {
  it('answers null for a task without a handoff and 404 for an unknown task', async () => {
    const task = await createTask({ title: 'No handoff' });
    const response = await api.request('GET', `/tasks/${task.id}/handoff`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ handoff: null, previous: null });
    expect((await api.request('GET', '/tasks/999999/handoff')).status).toBe(404);
    expect((await api.request('GET', '/tasks/abc/handoff')).status).toBe(404);
  });

  it('returns the stored handoff with its author', async () => {
    const task = await createTask({ title: 'With handoff' });
    await saveHandoff(api.testDb.db, task.id, {
      done: 'Parser',
      inProgress: '',
      nextSteps: 'Report',
      howToVerify: 'pnpm test',
      openQuestions: '',
      updatedBy: 'codex',
    });
    const response = await api.request('GET', `/tasks/${task.id}/handoff`);
    expect(response.body).toMatchObject({ handoff: { taskId: task.id, done: 'Parser', nextSteps: 'Report', updatedBy: 'codex' }, previous: null });
  });

  it('returns the version a save replaced; saving the same text again keeps no copy', async () => {
    const task = await createTask({ title: 'Replaced handoff' });
    const first = { done: 'Parser', inProgress: '', nextSteps: 'Report', howToVerify: 'pnpm test', openQuestions: '', updatedBy: 'import' };
    await saveHandoff(api.testDb.db, task.id, first);
    await saveHandoff(api.testDb.db, task.id, { ...first, updatedBy: 'claude' });
    expect((await api.request('GET', `/tasks/${task.id}/handoff`)).body).toMatchObject({ previous: null });
    await saveHandoff(api.testDb.db, task.id, { ...first, done: 'Parser and report', updatedBy: 'codex' });
    const response = await api.request('GET', `/tasks/${task.id}/handoff`);
    expect(response.body).toMatchObject({
      handoff: { done: 'Parser and report', updatedBy: 'codex' },
      previous: { taskId: task.id, done: 'Parser', updatedBy: 'claude', replacedAt: expect.any(String) as unknown },
    });
  });
});
