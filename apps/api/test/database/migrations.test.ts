import { sql, type Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS, migrateDown, migrateToLatest, rebuild } from '../../src/database/migrator';
import { parseArgs } from '../../src/database/migrate-args';
import type { Database } from '../../src/database/schema';
import { createTestDatabase, requireTestDatabase, type TestDatabase } from '../support/test-database';

const APP_TABLES = ['approvals', 'handoff_history', 'handoffs', 'projects', 'roles', 'run_events', 'run_settings', 'runs', 'tasks'];
let testDb: TestDatabase;

beforeAll(async () => {
  testDb = await createTestDatabase(await requireTestDatabase(__dirname));
});

afterAll(async () => {
  await testDb?.drop();
});

/** Tables in the public schema without Kysely's own bookkeeping tables. */
async function appTables(db: Kysely<Database>): Promise<string[]> {
  const { rows } = await sql<{ name: string }>`
    SELECT table_name AS name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name NOT LIKE 'kysely_%' ORDER BY table_name
  `.execute(db);
  return rows.map((row) => row.name);
}

async function columnExists(db: Kysely<Database>, table: string, column: string): Promise<boolean> {
  const { rows } = await sql<{ count: string }>`
    SELECT count(*) AS count FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = ${table} AND column_name = ${column}
  `.execute(db);
  return rows[0]?.count === '1';
}

describe('migrations', () => {
  it('apply to an empty database', async () => {
    expect(await appTables(testDb.db)).toEqual([]);
    expect(await migrateToLatest(testDb.db)).toEqual(Object.keys(MIGRATIONS).map((name) => `applied ${name}`));
    expect(await appTables(testDb.db)).toEqual(APP_TABLES);
    expect(await columnExists(testDb.db, 'tasks', 'status_changed_at')).toBe(true);
    expect(await columnExists(testDb.db, 'projects', 'cancelled_at')).toBe(true);
  });

  it('do nothing when already at the latest version', async () => {
    expect(await migrateToLatest(testDb.db)).toEqual([]);
  });

  it('roll back one at a time to an empty schema and apply again', async () => {
    expect(await columnExists(testDb.db, 'runs', 'origin')).toBe(true);
    expect(await migrateDown(testDb.db)).toEqual(['rolled back 0006_external_runs']);
    expect(await columnExists(testDb.db, 'runs', 'origin')).toBe(false);
    expect(await columnExists(testDb.db, 'runs', 'project_id')).toBe(false);
    expect(await appTables(testDb.db)).not.toContain('run_settings');
    expect(await columnExists(testDb.db, 'runs', 'warnings')).toBe(true);
    expect(await migrateDown(testDb.db)).toEqual(['rolled back 0005_handoff_sync']);
    expect(await columnExists(testDb.db, 'runs', 'warnings')).toBe(false);
    expect(await columnExists(testDb.db, 'runs', 'task_file_digest')).toBe(false);
    expect(await appTables(testDb.db)).not.toContain('handoff_history');
    expect(await columnExists(testDb.db, 'runs', 'events_offset')).toBe(true);
    expect(await migrateDown(testDb.db)).toEqual(['rolled back 0004_run_process']);
    expect(await columnExists(testDb.db, 'runs', 'events_offset')).toBe(false);
    expect(await columnExists(testDb.db, 'run_events', 'readable')).toBe(false);
    expect(await columnExists(testDb.db, 'approvals', 'status_on_approve')).toBe(true);
    expect(await migrateDown(testDb.db)).toEqual(['rolled back 0003_approval_outcomes']);
    expect(await columnExists(testDb.db, 'approvals', 'status_on_approve')).toBe(false);
    expect(await columnExists(testDb.db, 'approvals', 'decided_by')).toBe(false);
    expect(await migrateDown(testDb.db)).toEqual(['rolled back 0002_backlog_times']);
    expect(await appTables(testDb.db)).toEqual(APP_TABLES.filter((table) => !['handoff_history', 'run_settings'].includes(table)));
    expect(await columnExists(testDb.db, 'tasks', 'status_changed_at')).toBe(false);
    expect(await columnExists(testDb.db, 'projects', 'cancelled_at')).toBe(false);
    expect(await migrateDown(testDb.db)).toEqual(['rolled back 0001_initial']);
    expect(await appTables(testDb.db)).toEqual([]);
    await migrateToLatest(testDb.db);
    expect(await appTables(testDb.db)).toEqual(APP_TABLES);
  });

  it('rebuild drops the data and recreates every table', async () => {
    await testDb.db.insertInto('projects').values({ name: 'Rebuild', repositoryPath: 'C:/dev/rebuild' }).execute();
    expect(await rebuild(testDb.db)).toEqual([
      'rolled back 0006_external_runs',
      'rolled back 0005_handoff_sync',
      'rolled back 0004_run_process',
      'rolled back 0003_approval_outcomes',
      'rolled back 0002_backlog_times',
      'rolled back 0001_initial',
      'applied 0001_initial',
      'applied 0002_backlog_times',
      'applied 0003_approval_outcomes',
      'applied 0004_run_process',
      'applied 0005_handoff_sync',
      'applied 0006_external_runs',
    ]);
    expect(await appTables(testDb.db)).toEqual(APP_TABLES);
    expect(await testDb.db.selectFrom('projects').selectAll().execute()).toEqual([]);
  });
});

describe('migrate command arguments', () => {
  it('defaults to latest on the .env database', () => {
    expect(parseArgs([])).toEqual({ command: 'latest', database: undefined, confirmed: false });
  });

  it('accepts down and a target database', () => {
    expect(parseArgs(['--', 'down', '--database', 'backlog_copy'])).toEqual({
      command: 'down',
      database: 'backlog_copy',
      confirmed: false,
    });
  });

  it('refuses rebuild without --confirm', () => {
    expect(() => parseArgs(['rebuild'])).toThrow('--confirm');
    expect(parseArgs(['rebuild', '--confirm']).command).toBe('rebuild');
  });

  it('rejects unknown arguments and unsafe database names', () => {
    expect(() => parseArgs(['sideways'])).toThrow('Unknown argument: sideways');
    expect(() => parseArgs(['--database', 'x; DROP DATABASE y'])).toThrow('--database');
    expect(() => parseArgs(['--database'])).toThrow('--database');
  });
});
