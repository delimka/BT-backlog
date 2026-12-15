import type { INestApplication } from '@nestjs/common';
import type { AddressInfo } from 'node:net';
import type { RunsConfig } from '../../src/config';
import { migrateToLatest } from '../../src/database/migrator';
import { startServer } from '../../src/server';
import { createTestDatabase, requireTestDatabase, type TestDatabase } from './test-database';

export interface ApiResponse {
  status: number;
  /** Parsed JSON, or the raw text when the body is not JSON. */
  body: unknown;
  text: string;
}

export interface TestApi {
  baseUrl: string;
  testDb: TestDatabase;
  request(method: string, path: string, body?: unknown, rawBody?: string): Promise<ApiResponse>;
  close(): Promise<void>;
}

/** Starts the API on a free loopback port against a fresh, migrated test database. */
export async function startTestApi(start: string, runs?: RunsConfig): Promise<TestApi> {
  const config = await requireTestDatabase(start);
  const testDb = await createTestDatabase(config);
  let app: INestApplication | undefined;
  try {
    await migrateToLatest(testDb.db);
    app = await startServer(
      { port: 0, database: { ...config.database, database: testDb.name }, ...(runs === undefined ? {} : { runs }) },
      { logLevel: 'silent' },
    );
  } catch (error) {
    await testDb.drop();
    throw error;
  }
  const { port } = (app.getHttpServer() as { address(): AddressInfo }).address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const running = app;

  return {
    baseUrl,
    testDb,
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
    async close() {
      await running.close();
      await testDb.drop();
    },
  };
}
