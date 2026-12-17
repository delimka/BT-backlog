// In-process browser-test API, using compiled production modules and an isolated, disposable database.
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import pg from 'pg';
import { loadRootEnv, readApiConfig, readStartSettings } from '../../dist/config.js';
import { createKysely } from '../../dist/database/kysely.js';
import { migrateToLatest } from '../../dist/database/migrator.js';
import { startServer } from '../../dist/server.js';

const { Client } = pg;
export const startBrowserApi = async (port, fixtureDirectory) => {
  loadRootEnv(resolve(fixtureDirectory, '../../../..'));
  const config = readApiConfig(process.env);
  const { database } = config;
  // Only the database variables come from the developer's environment; other settings use their defaults.
  const settings = readStartSettings({ ...Object.fromEntries(['POSTGRES_USER', 'POSTGRES_PASSWORD', 'POSTGRES_DB', 'POSTGRES_PORT']
    .map((name) => [name, process.env[name]])), BT_RUN_TIMEOUT_SECONDS: '60' });
  const name = `bt_backlog_test_${randomBytes(8).toString('hex')}`;
  const statement = async (text) => {
    const client = new Client({ ...database, database: 'postgres', connectionTimeoutMillis: 2000, query_timeout: 2000 });
    try { await client.connect(); await client.query(text); }
    finally { await client.end(); }
  };
  const repository = mkdtempSync(join(tmpdir(), 'backlog-browser-'));
  const removeRepository = () => {
    if (dirname(repository) !== resolve(tmpdir()) || !basename(repository).startsWith('backlog-browser-')) {
      throw new Error('Refusing to remove a directory outside the browser test workspace');
    }
    rmSync(repository, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  };
  let app;
  try {
    mkdirSync(join(repository, 'docs'));
    writeFileSync(join(repository, 'docs/HANDOFF.md'), '# Test handoff\n');
    await statement(`CREATE DATABASE "${name}"`);
    const testDatabase = { ...database, database: name };
    const db = createKysely(testDatabase);
    try { await migrateToLatest(db); }
    finally { await db.destroy(); }
    process.env.FAKE_RUNTIME_SCENARIO = 'interactive';
    app = await startServer({
      ...config, port, database: testDatabase, runtimeEntry: join(fixtureDirectory, 'fake-runtime.mjs'), settings,
    }, { logLevel: 'silent' });
    return {
      repository,
      /** Runs one statement in the test database, for state the HTTP API does not set (imported task files). */
      async query(text, values = []) {
        const client = new Client({ ...testDatabase, connectionTimeoutMillis: 2000, query_timeout: 2000 });
        try { await client.connect(); return (await client.query(text, values)).rows; }
        finally { await client.end(); }
      },
      async close() {
        await app.close();
        await statement(`DROP DATABASE "${name}" WITH (FORCE)`);
        removeRepository();
        delete process.env.FAKE_RUNTIME_SCENARIO;
      },
    };
  } catch (error) {
    await app?.close();
    await statement(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    removeRepository();
    throw error;
  }
};
