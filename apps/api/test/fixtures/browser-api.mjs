// In-process browser-test API, using compiled production modules and an isolated, disposable database.
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import pg from 'pg';
import { CONFIG_FILE_NAME, loadRootEnv, readApiConfig } from '../../dist/config.js';
import { createKysely } from '../../dist/database/kysely.js';
import { migrateToLatest } from '../../dist/database/migrator.js';
import { startServer } from '../../dist/server.js';
import { readTestSettings } from '../support/test-run-settings.mts';

const { Client } = pg;
export const startBrowserApi = async (port, fixtureDirectory) => {
  loadRootEnv(resolve(fixtureDirectory, '../../../..'));
  // Only the database variables come from the developer's environment; the settings come from a configuration file
  // of the test's own, which the settings page writes.
  const env = Object.fromEntries(['POSTGRES_USER', 'POSTGRES_PASSWORD', 'POSTGRES_DB', 'POSTGRES_PORT'].map((name) => [name, process.env[name]]));
  const fileSettings = { api: { runTimeoutSeconds: 60 } };
  const name = `bt_backlog_test_${randomBytes(8).toString('hex')}`;
  const statement = async (text) => {
    const client = new Client({ ...database, database: 'postgres', connectionTimeoutMillis: database.timeoutMs, query_timeout: database.timeoutMs });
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
  const configFile = join(repository, CONFIG_FILE_NAME);
  writeFileSync(configFile, JSON.stringify(fileSettings));
  const settings = readTestSettings();
  const config = readApiConfig(env, fileSettings, configFile);
  // Test connections wait the test timeout (docs/settings.md, test settings), not the app's own database timeout.
  const database = { ...config.database, timeoutMs: settings.databaseTimeoutMs };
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
      ...config, port, database: testDatabase, runtimeEntry: join(fixtureDirectory, 'fake-runtime.mjs'),
    }, { logLevel: 'silent' });
    return {
      repository,
      /** The API's configuration file, which the settings page writes. */
      configFile,
      /** Runs one statement in the test database, for state the HTTP API does not set (imported task files). */
      async query(text, values = []) {
        const client = new Client({ ...testDatabase, connectionTimeoutMillis: database.timeoutMs, query_timeout: database.timeoutMs });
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
