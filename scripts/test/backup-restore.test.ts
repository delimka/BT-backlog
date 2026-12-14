import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  REPO_ROOT,
  assertDatabaseName,
  backupDatabase,
  loadRootEnv,
  query,
  readDbEnv,
  restoreDatabase,
} from '../lib/db.ts';

// Needs the Docker database: `docker compose up -d db` with a filled-in .env.
const run = promisify(execFile);
const suffix = randomBytes(4).toString('hex');
const source = `backup_test_src_${suffix}`;
const restored = `backup_test_dst_${suffix}`;
const refused = `backup_test_nonempty_${suffix}`;
let user: string;
let workDir: string;

async function admin(sql: string): Promise<string> {
  return query({ user, database: 'postgres' }, sql);
}

async function rowCounts(database: string): Promise<string> {
  return query({ user, database }, 'SELECT (SELECT count(*) FROM projects) || \',\' || (SELECT count(*) FROM tasks)');
}

async function runScript(script: string, args: string[]): Promise<string> {
  const { stdout } = await run(process.execPath, [join(REPO_ROOT, 'scripts', script), ...args], {
    cwd: REPO_ROOT,
    timeout: 120000,
    windowsHide: true,
  });
  return stdout;
}

const SETUP_HINT =
  'Database tests need the Docker database: copy .env.example to .env, fill in the values, ' +
  'then run `docker compose up -d --wait db`.';
let ready = false;

/** Fails the file with one clear message when .env or the database container is missing. */
async function requireTestDatabase(): Promise<void> {
  loadRootEnv();
  try {
    user = readDbEnv(process.env).user;
    await admin('SELECT 1');
  } catch (error) {
    const noEnvFile = existsSync(join(REPO_ROOT, '.env')) ? '' : ' No .env file found.';
    throw new Error(`${SETUP_HINT}${noEnvFile} ${error instanceof Error ? error.message : String(error)}`);
  }
}

beforeAll(async () => {
  await requireTestDatabase();
  ready = true;
  workDir = mkdtempSync(join(tmpdir(), 'bt-backlog-backup-'));
  await admin(`CREATE DATABASE ${source}`);
  await query(
    { user, database: source },
    `CREATE TABLE projects (id serial PRIMARY KEY, name text NOT NULL);
     CREATE TABLE tasks (id serial PRIMARY KEY, project_id int NOT NULL REFERENCES projects(id), title text NOT NULL);
     INSERT INTO projects (name) VALUES ('Alpha'), ('Beta');
     INSERT INTO tasks (project_id, title) VALUES (1, 'First'), (1, 'Second'), (2, 'Third ''quoted'' title');`,
  );
});

afterAll(async () => {
  // Nothing was created when the precheck failed; cleanup would only repeat its error.
  if (!ready) {
    return;
  }
  for (const database of [source, restored, refused]) {
    await admin(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
  }
  rmSync(workDir, { recursive: true, force: true });
});

describe('db-backup and db-restore', () => {
  it('restore of a dump into an empty database reproduces the row counts', async () => {
    const file = join(workDir, 'roundtrip.sql');
    expect(await runScript('db-backup.ts', [file, '--database', source])).toContain('Backup finished.');
    expect(await runScript('db-restore.ts', [file, '--database', restored])).toContain(
      'Restore finished (database created).',
    );

    expect(await rowCounts(source)).toBe('2,3');
    expect(await rowCounts(restored)).toBe('2,3');
    expect(await query({ user, database: restored }, 'SELECT title FROM tasks WHERE id = 3')).toBe(
      "Third 'quoted' title",
    );
    // Sequences are restored too, so new rows do not collide with restored ids.
    expect(await query({ user, database: restored }, "SELECT nextval(pg_get_serial_sequence('tasks', 'id'))")).toBe('4');
  });

  it('refuses to restore into a database that already has tables', async () => {
    const file = join(workDir, 'refuse.sql');
    await backupDatabase({ user, database: source }, file);
    await admin(`CREATE DATABASE ${refused}`);
    await query({ user, database: refused }, 'CREATE TABLE keep_me (id int)');

    await expect(restoreDatabase({ user, database: refused }, file)).rejects.toThrow(/is not empty/);
    expect(await query({ user, database: refused }, 'SELECT count(*) FROM keep_me')).toBe('0');
  });

  it('rejects a missing dump file before touching the database', async () => {
    await expect(restoreDatabase({ user, database: restored }, join(workDir, 'missing.sql'))).rejects.toThrow(
      /Dump file not found/,
    );
  });

  it.each(['Backlog', 'x;DROP DATABASE postgres', '', 'a'.repeat(64)])('rejects the database name %j', (name) => {
    expect(() => assertDatabaseName(name)).toThrow(/Invalid database name/);
  });
});
