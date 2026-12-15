import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrateToLatest } from '../../src/database/migrator';
import { getHandoff } from '../../src/handoffs/handoffs.repository';
import { findTaskFiles, formatReport, importTasks, sourceFileKey } from '../../src/import/import-tasks';
import { listTasks, updateTask } from '../../src/tasks/tasks.repository';
import { createTestDatabase, requireTestDatabase, type TestDatabase } from '../support/test-database';

// The import against a fresh, migrated test database (needs the Docker database).
const ROOT = join(__dirname, '..', 'fixtures', 'import');
let testDb: TestDatabase;

beforeAll(async () => {
  testDb = await createTestDatabase(await requireTestDatabase(__dirname));
  await migrateToLatest(testDb.db);
});

afterAll(async () => {
  await testDb?.drop();
});

describe('findTaskFiles and sourceFileKey', () => {
  it('finds only .md files directly inside tasks folders', async () => {
    const files = await findTaskFiles(ROOT);
    expect(files.map((file) => sourceFileKey(file))).toEqual([
      'alpha/tasks/001-complete.md',
      'alpha/tasks/002-missing-handoff.md',
      'alpha/tasks/003-unknown-status.md',
      'beta/tasks/001-broken-front-matter.md',
      'beta/tasks/002-no-front-matter.md',
    ]);
  });

  it('normalises separators, case and the root', () => {
    expect(sourceFileKey('C:\\Labs\\products\\Alpha\\tasks\\001-X.md')).toBe(
      sourceFileKey('D:/other/clone/products/alpha/tasks/001-x.md'),
    );
  });
});

describe('importTasks', () => {
  it('imports parsable files, reports failures and creates a project per product folder', async () => {
    const report = await importTasks(testDb.db, ROOT);
    expect(report.found).toBe(5);
    expect(report.created.map((item) => item.sourceFile)).toEqual([
      'alpha/tasks/001-complete.md',
      'alpha/tasks/002-missing-handoff.md',
      'alpha/tasks/003-unknown-status.md',
    ]);
    expect(report.failed.map((item) => item.file)).toEqual([
      'products/beta/tasks/001-broken-front-matter.md',
      'products/beta/tasks/002-no-front-matter.md',
    ]);
    expect(report.created.length + report.skipped.length + report.failed.length).toBe(report.found);
    expect(report.projectsCreated).toEqual(['alpha']);

    const tasks = await listTasks(testDb.db);
    expect(tasks.map((task) => [task.title, task.status, task.position])).toEqual([
      ['Build the importer', 'review', 0],
      ['No handoff yet', 'done', 1],
      ['Blocked and odd', 'todo', 2],
    ]);
    expect(tasks[0]?.acceptanceCriteria).toContain('- [x] Reads every file');

    const handoff = await getHandoff(testDb.db, tasks[0]!.id);
    expect(handoff).toMatchObject({ inProgress: 'fixtures', updatedBy: 'codex' });
    expect(await getHandoff(testDb.db, tasks[1]!.id)).toBeUndefined();

    const text = formatReport(report);
    expect(text).toContain('Found 5 task files: 3 created, 0 skipped, 2 failed.');
    expect(text).toContain('status "blocked" -> todo');
  });

  it('creates no duplicates on a second run and keeps edits made in the app', async () => {
    const [first] = await listTasks(testDb.db);
    await updateTask(testDb.db, first!.id, { title: 'Edited in the app' });

    const report = await importTasks(testDb.db, ROOT);
    expect(report.created).toEqual([]);
    expect(report.skipped.map((item) => item.reason)).toEqual(['already imported', 'already imported', 'already imported']);
    expect(report.failed).toHaveLength(2);
    expect(report.projectsCreated).toEqual([]);

    const tasks = await listTasks(testDb.db);
    expect(tasks).toHaveLength(3);
    expect(tasks[0]?.title).toBe('Edited in the app');
  });
});
