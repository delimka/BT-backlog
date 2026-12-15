import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrateToLatest } from '../../src/database/migrator';
import {
  DEPARTMENTS,
  ROLES_BY_DEPARTMENT,
  TASK_STATUSES,
  isRoleInDepartment,
  type Department,
  type Role,
} from '../../src/database/vocabulary';
import { createTestDatabase, requireTestDatabase, type TestDatabase } from '../support/test-database';

// Inserts use raw SQL so invalid values reach the database; the typed query builder would refuse them earlier.
let testDb: TestDatabase;
let projectId: string;
let position = 0;

beforeAll(async () => {
  testDb = await createTestDatabase(await requireTestDatabase(__dirname));
  await migrateToLatest(testDb.db);
  const project = await testDb.db
    .insertInto('projects')
    .values({ name: 'Constraints', repositoryPath: 'C:/dev/constraints' })
    .returning('id')
    .executeTakeFirstOrThrow();
  projectId = project.id;
});

afterAll(async () => {
  await testDb?.drop();
});

async function insertTask(values: { status?: string; department?: string; role?: string; priority?: string }) {
  position += 1;
  const { status = 'todo', department = 'product-engineering', role = 'developer', priority = 'medium' } = values;
  await sql`
    INSERT INTO tasks (project_id, title, department, role, priority, status, position)
    VALUES (${projectId}, 'Task', ${department}, ${role}, ${priority}, ${status}, ${position})
  `.execute(testDb.db);
}

async function insertRun(taskId: string, status = 'running'): Promise<string> {
  // The database clock sets both times: the host clock can be behind the database container's.
  const { rows } = await sql<{ id: string }>`
    INSERT INTO runs (task_id, start_provider, provider, permission_profile, status, finished_at)
    VALUES (${taskId}, 'claude', 'claude', 'default', ${status}, CASE WHEN ${status} = 'running' THEN NULL ELSE now() END)
    RETURNING id
  `.execute(testDb.db);
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('run not inserted');
  return id;
}

async function anyTaskId(): Promise<string> {
  const task = await testDb.db.selectFrom('tasks').select('id').where('projectId', '=', projectId).executeTakeFirst();
  if (task === undefined) throw new Error('no task');
  return task.id;
}

describe('task status', () => {
  it.each(TASK_STATUSES)('accepts %s', async (status) => {
    await expect(insertTask({ status })).resolves.toBeUndefined();
  });

  it.each(['blocked', 'Done', ''])('rejects "%s"', async (status) => {
    await expect(insertTask({ status })).rejects.toThrow(/tasks_status_check/);
  });
});

describe('task department and role', () => {
  const pairs = DEPARTMENTS.flatMap((department) =>
    ROLES_BY_DEPARTMENT[department].map((role): [Department, Role] => [department, role]),
  );

  it('the database role list matches the departments and roles in vocabulary.ts', async () => {
    const rows = await testDb.db.selectFrom('roles').select(['department', 'name']).orderBy('name').execute();
    expect(rows.map((row): [string, string] => [row.department, row.name])).toEqual(
      [...pairs].sort((a, b) => a[1].localeCompare(b[1])),
    );
    expect(DEPARTMENTS).toEqual(['management', 'product-engineering', 'sales-marketing', 'documents-legal', 'finance']);
  });

  it.each(pairs)('accepts %s / %s', async (department, role) => {
    await expect(insertTask({ department, role })).resolves.toBeUndefined();
  });

  it('rejects an unknown department', async () => {
    await expect(insertTask({ department: 'engineering', role: 'developer' })).rejects.toThrow(/tasks_department_check/);
  });

  it('rejects an unknown role', async () => {
    await expect(insertTask({ department: 'product-engineering', role: 'tester' })).rejects.toThrow(
      /tasks_role_in_department/,
    );
  });

  it.each([
    ['management', 'developer'],
    ['finance', 'legal'],
    ['product-engineering', 'cto'],
    ['sales-marketing', 'qa-engineer'],
    ['documents-legal', 'finance'],
  ])('rejects role outside its department: %s / %s', async (department, role) => {
    expect(isRoleInDepartment(department, role)).toBe(false);
    await expect(insertTask({ department, role })).rejects.toThrow(/tasks_role_in_department/);
  });

  it('the TypeScript check agrees with the database', () => {
    expect(isRoleInDepartment('product-engineering', 'developer')).toBe(true);
    expect(isRoleInDepartment('toString', 'developer')).toBe(false);
  });
});

describe('task fields', () => {
  it('rejects an unknown priority', async () => {
    await expect(insertTask({ priority: 'urgent' })).rejects.toThrow(/tasks_priority_check/);
  });

  it('rejects two tasks at one position in a project', async () => {
    await sql`
      INSERT INTO tasks (project_id, title, department, role, position)
      VALUES (${projectId}, 'A', 'finance', 'finance', 1000)
    `.execute(testDb.db);
    await expect(
      sql`
        INSERT INTO tasks (project_id, title, department, role, position)
        VALUES (${projectId}, 'B', 'finance', 'finance', 1000)
      `.execute(testDb.db),
    ).rejects.toThrow(/tasks_project_position_unique/);
  });

  it('rejects two tasks imported from one source file', async () => {
    const insert = (pos: number) => sql`
      INSERT INTO tasks (project_id, title, department, role, position, source_file)
      VALUES (${projectId}, 'Imported', 'finance', 'finance', ${pos}, 'products/a/tasks/001-x.md')
    `;
    await insert(2000).execute(testDb.db);
    await expect(insert(2001).execute(testDb.db)).rejects.toThrow(/tasks_source_file_key/);
  });
});

describe('runs and run events', () => {
  it('stores an event once when the same (run, sequence) is inserted twice', async () => {
    const runId = await insertRun(await anyTaskId(), 'succeeded');
    const insert = sql`
      INSERT INTO run_events (run_id, sequence, schema_version, type, payload, event_time)
      VALUES (${runId}, 7, '1', 'step', '{"a":1}', now())
      ON CONFLICT (run_id, sequence) DO NOTHING
    `;
    await insert.execute(testDb.db);
    await insert.execute(testDb.db);
    const rows = await testDb.db.selectFrom('runEvents').selectAll().where('runId', '=', runId).execute();
    expect(rows).toHaveLength(1);
    // Without ON CONFLICT the duplicate is an error, not a second row.
    await expect(
      sql`
        INSERT INTO run_events (run_id, sequence, schema_version, type, payload, event_time)
        VALUES (${runId}, 7, '1', 'step', '{}', now())
      `.execute(testDb.db),
    ).rejects.toThrow(/run_events_pkey/);
  });

  it('allows one running run per task', async () => {
    const taskId = await anyTaskId();
    await insertRun(taskId);
    await expect(insertRun(taskId)).rejects.toThrow(/runs_one_running_per_task/);
  });

  it('rejects an unknown provider and a finished run without a finish time', async () => {
    const taskId = await anyTaskId();
    await expect(
      sql`
        INSERT INTO runs (task_id, start_provider, provider, permission_profile)
        VALUES (${taskId}, 'gemini', 'gemini', 'default')
      `.execute(testDb.db),
    ).rejects.toThrow(/runs_(start_)?provider_check/);
    await expect(
      sql`
        INSERT INTO runs (task_id, start_provider, provider, permission_profile, status)
        VALUES (${taskId}, 'codex', 'codex', 'default', 'failed')
      `.execute(testDb.db),
    ).rejects.toThrow(/runs_finished_when_not_running/);
  });
});

describe('approvals', () => {
  it('rejects a decision without a comment', async () => {
    const taskId = await anyTaskId();
    await expect(
      sql`
        INSERT INTO approvals (task_id, request, decision, comment, decided_at, decided_by)
        VALUES (${taskId}, 'Release?', 'approved', '  ', now(), 'owner')
      `.execute(testDb.db),
    ).rejects.toThrow(/approvals_decision_complete/);
  });

  it('rejects an unknown decision', async () => {
    const taskId = await anyTaskId();
    await expect(
      sql`
        INSERT INTO approvals (task_id, request, decision, comment, decided_at, decided_by)
        VALUES (${taskId}, 'Release?', 'maybe', 'Not sure', now(), 'owner')
      `.execute(testDb.db),
    ).rejects.toThrow(/approvals_decision_check/);
  });
});

describe('times set by the database clock (migration 0002)', () => {
  async function updateTask(id: string, assignment: ReturnType<typeof sql>) {
    const { rows } = await sql<{ updatedIsNow: boolean; statusChangedIsNow: boolean; statusChangedAt: Date }>`
      UPDATE tasks SET ${assignment} WHERE id = ${id}
      RETURNING updated_at = now() AS updated_is_now, status_changed_at = now() AS status_changed_is_now,
        status_changed_at
    `.execute(testDb.db);
    const row = rows[0];
    if (row === undefined) throw new Error('task not updated');
    return row;
  }

  it('overwrites a host time written to tasks.updated_at or projects.updated_at', async () => {
    const id = await anyTaskId();
    const task = await updateTask(id, sql`updated_at = '2000-01-01T00:00:00Z'`);
    expect(task.updatedIsNow).toBe(true);
    const { rows } = await sql<{ isNow: boolean }>`
      UPDATE projects SET updated_at = '2000-01-01T00:00:00Z' WHERE id = ${projectId} RETURNING updated_at = now() AS is_now
    `.execute(testDb.db);
    expect(rows[0]?.isNow).toBe(true);
  });

  it('sets status_changed_at on insert, ignoring a value from the caller', async () => {
    position += 1;
    const { rows } = await sql<{ isNow: boolean }>`
      INSERT INTO tasks (project_id, title, department, role, position, status_changed_at)
      VALUES (${projectId}, 'Clock', 'management', 'cto', ${position}, '2000-01-01T00:00:00Z')
      RETURNING status_changed_at = now() AS is_now
    `.execute(testDb.db);
    expect(rows[0]?.isNow).toBe(true);
  });

  it('moves status_changed_at only when the status changes', async () => {
    const id = await anyTaskId();
    await updateTask(id, sql`status = 'todo'`);
    const before = await updateTask(id, sql`status = 'review'`);
    expect(before.statusChangedIsNow).toBe(true);

    const titleEdit = await updateTask(id, sql`title = 'Renamed'`);
    expect(titleEdit.updatedIsNow).toBe(true);
    expect(titleEdit.statusChangedIsNow).toBe(false);
    expect(titleEdit.statusChangedAt).toEqual(before.statusChangedAt);

    const sameStatus = await updateTask(id, sql`status = 'review', status_changed_at = '2000-01-01T00:00:00Z'`);
    expect(sameStatus.statusChangedAt).toEqual(before.statusChangedAt);

    const changed = await updateTask(id, sql`status = 'done'`);
    expect(changed.statusChangedIsNow).toBe(true);
    expect(changed.statusChangedAt.getTime()).toBeGreaterThan(before.statusChangedAt.getTime());
  });
});
