import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApi, type TestApi } from '../support/test-api';

// Project endpoints against a fresh, migrated test database (needs the Docker database).
let api: TestApi;

beforeAll(async () => {
  api = await startTestApi(__dirname);
});

afterAll(async () => {
  await api?.close();
});

interface ProjectBody {
  id: string;
  name: string;
  repositoryPath: string;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

async function create(name: string): Promise<ProjectBody> {
  const response = await api.request('POST', '/projects', { name, repositoryPath: `C:/dev/${name}` });
  expect(response.status).toBe(201);
  return response.body as ProjectBody;
}

describe('POST /projects', () => {
  it('creates a project with trimmed text and no cancellation', async () => {
    const response = await api.request('POST', '/projects', { name: '  Alpha ', repositoryPath: ' C:/dev/alpha ' });
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ name: 'Alpha', repositoryPath: 'C:/dev/alpha', cancelledAt: null });
    expect((response.body as ProjectBody).id).toMatch(/^[1-9][0-9]*$/);
  });

  it.each([
    [{ repositoryPath: 'C:/dev/x' }, 'name', 'name is required'],
    [{ name: '   ', repositoryPath: 'C:/dev/x' }, 'name', 'name must not be empty'],
    [{ name: 5, repositoryPath: 'C:/dev/x' }, 'name', 'name must be a string'],
    [{ name: 'X' }, 'repositoryPath', 'repositoryPath is required'],
    [{ name: 'X', repositoryPath: 'C:/x', owner: 'me' }, 'owner', 'owner is not a known field'],
    [{ name: 'X', repositoryPath: 'C:/x', cancelledAt: null }, 'cancelledAt', 'cancelledAt is set by POST /projects/:id/cancel'],
    [[], 'body', 'body must be a JSON object'],
    [{ name: 'a\u0000b', repositoryPath: 'C:/x' }, 'name', 'name must not contain a NUL character'],
    [{ name: 'n'.repeat(201), repositoryPath: 'C:/x' }, 'name', 'name must be at most 200 characters'],
    [{ name: 'X', repositoryPath: 'C:/x', constructor: 1 }, 'constructor', 'constructor is not a known field'],
  ])('answers 400 naming the field for %j', async (body, field, message) => {
    const response = await api.request('POST', '/projects', body);
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ statusCode: 400, error: 'Bad Request', message, field });
  });

  it('answers 400 without details for malformed JSON', async () => {
    const response = await api.request('POST', '/projects', undefined, '{"name":');
    expect(response.status).toBe(400);
    expect(response.text).not.toMatch(/\bat \S+:\d+/);
  });

  it('answers 409 naming the field for a duplicate name', async () => {
    await create('Duplicate');
    const response = await api.request('POST', '/projects', { name: 'Duplicate', repositoryPath: 'C:/dev/other' });
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ field: 'name', message: 'name must be unique: a project named "Duplicate" already exists' });
  });
});

describe('GET /projects', () => {
  it('lists projects by name and reads one by id', async () => {
    const zulu = await create('Zulu');
    const list = await api.request('GET', '/projects');
    expect(list.status).toBe(200);
    const names = (list.body as ProjectBody[]).map((project) => project.name);
    expect(names).toEqual([...names].sort());
    expect(names).toContain('Zulu');

    const one = await api.request('GET', `/projects/${zulu.id}`);
    expect(one.status).toBe(200);
    expect(one.body).toEqual(zulu);
  });

  it.each(['999999999', 'abc', '0', '99999999999999999999'])('answers 404 for id %s', async (id) => {
    const response = await api.request('GET', `/projects/${id}`);
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ statusCode: 404, error: 'Not Found', message: `Project ${id} not found` });
  });
});

describe('PATCH /projects/:id', () => {
  it('changes only the given fields', async () => {
    const project = await create('Patch me');
    const response = await api.request('PATCH', `/projects/${project.id}`, { repositoryPath: 'C:/dev/moved' });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: project.id, name: 'Patch me', repositoryPath: 'C:/dev/moved' });
  });

  it('answers 400 for an empty name, 409 for a taken name and 404 for an unknown id', async () => {
    const project = await create('Patch errors');
    await create('Taken');
    expect((await api.request('PATCH', `/projects/${project.id}`, { name: '' })).body).toMatchObject({
      statusCode: 400,
      field: 'name',
    });
    expect((await api.request('PATCH', `/projects/${project.id}`, { name: 'Taken' })).status).toBe(409);
    expect((await api.request('PATCH', '/projects/999999999', { name: 'Nobody' })).status).toBe(404);
    expect((await api.request('PATCH', '/projects/abc', { name: 'Nobody' })).status).toBe(404);
  });
});

describe('POST /projects/:id/cancel', () => {
  it('cancels a project once and keeps the first time', async () => {
    const project = await create('Cancel me');
    const first = await api.request('POST', `/projects/${project.id}/cancel`);
    expect(first.status).toBe(200);
    const cancelledAt = (first.body as ProjectBody).cancelledAt;
    expect(cancelledAt).not.toBeNull();
    const second = await api.request('POST', `/projects/${project.id}/cancel`);
    expect((second.body as ProjectBody).cancelledAt).toBe(cancelledAt);
  });

  it('answers 404 for an unknown id', async () => {
    expect((await api.request('POST', '/projects/999999999/cancel')).status).toBe(404);
  });
});
