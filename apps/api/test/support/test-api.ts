import type { INestApplication } from '@nestjs/common';
import type { AddressInfo } from 'node:net';
import type { ApiConfig } from '../../src/config';
import { migrateToLatest } from '../../src/database/migrator';
import { startServer } from '../../src/server';
import { createTestDatabase, requireTestDatabase, type TestDatabase } from './test-database';
import { createTestConfigFile, testStartSettings, type TestConfigFile, type TestFileValues } from './test-settings';

export interface ApiResponse {
  status: number;
  /** Parsed JSON, or the raw text when the body is not JSON. */
  body: unknown;
  text: string;
}

export interface TestApi {
  baseUrl: string;
  testDb: TestDatabase;
  /** The API's configuration file, in a temporary folder; `write` edits it as a person would. */
  configFile: TestConfigFile;
  request(method: string, path: string, body?: unknown, rawBody?: string): Promise<ApiResponse>;
  /** Stops the API and starts a new one on the same database, as a restart does. */
  restart(): Promise<void>;
  close(): Promise<void>;
}

export interface TestApiOptions {
  /** The runtime entry point; runs are not set up without one. */
  runtimeEntry?: string;
  /** The `api` section of the configuration file the API starts with (`{ runTimeoutSeconds: 60 }`); the developer's own file is not used. */
  settings?: TestFileValues;
}

/** Starts the API on a free loopback port against a fresh, migrated test database. */
export async function startTestApi(start: string, options: TestApiOptions = {}): Promise<TestApi> {
  const config = await requireTestDatabase(start);
  const testDb = await createTestDatabase(config);
  const configFile = createTestConfigFile(options.settings);
  const apiConfig: ApiConfig = {
    ...config,
    port: 0,
    database: { ...config.database, database: testDb.name },
    runtimeEntry: options.runtimeEntry ?? null,
    configFile: configFile.path,
    settings: testStartSettings(options.settings),
  };
  let app: INestApplication | undefined;
  try {
    await migrateToLatest(testDb.db);
    app = await startServer(apiConfig, { logLevel: 'silent' });
  } catch (error) {
    await testDb.drop();
    configFile.remove();
    throw error;
  }
  const urlOf = (started: INestApplication) => `http://127.0.0.1:${(started.getHttpServer() as { address(): AddressInfo }).address().port}`;
  let baseUrl = urlOf(app);
  let running = app;

  return {
    get baseUrl() { return baseUrl; },
    testDb,
    configFile,
    async request(method, path, body, rawBody) {
      const payload = rawBody ?? (body === undefined ? undefined : JSON.stringify(body));
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: payload === undefined ? {} : { 'content-type': 'application/json' },
        ...(payload === undefined ? {} : { body: payload }),
        signal: AbortSignal.timeout(5000),
      });
      const text = await response.text();
      let parsed: unknown = text;
      try {
        parsed = JSON.parse(text);
      } catch {
        // Not JSON: keep the text so the test can show what came back.
      }
      return { status: response.status, body: parsed, text };
    },
    async restart() {
      await running.close();
      running = await startServer(apiConfig, { logLevel: 'silent' });
      baseUrl = urlOf(running);
    },
    async close() {
      await running.close();
      await testDb.drop();
      configFile.remove();
    },
  };
}
