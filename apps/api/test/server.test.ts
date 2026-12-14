import type { INestApplication } from '@nestjs/common';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ApiConfig } from '../src/config';
import { startServer } from '../src/server';
import { requireTestDatabase } from './support/test-database';

// These tests need the Docker database: `docker compose up -d db` with a filled-in .env.
let config: ApiConfig;
let app: INestApplication | undefined;

beforeAll(async () => {
  config = { ...(await requireTestDatabase(__dirname)), port: 0 };
});

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function start(overrides: Partial<ApiConfig> = {}): Promise<{ address: AddressInfo; baseUrl: string }> {
  app = await startServer({ ...config, ...overrides }, { logLevel: 'silent' });
  const address = (app.getHttpServer() as { address(): AddressInfo }).address();
  return { address, baseUrl: `http://127.0.0.1:${address.port}` };
}

describe('API server', () => {
  it('listens on 127.0.0.1 only', async () => {
    const { address } = await start();
    expect(address.address).toBe('127.0.0.1');
    expect(address.family).toBe('IPv4');
  });

  it('GET /health returns 200 when the database answers', async () => {
    const { baseUrl } = await start();
    const response = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(5000) });
    expect(response.status).toBe(200);
    expect(response.headers.get('x-powered-by')).toBeNull();
    expect(await response.json()).toEqual({ status: 'ok', database: 'up' });
  });

  it('GET /health returns 503 when the database rejects the connection', async () => {
    const { baseUrl } = await start({
      database: { ...config.database, password: `${config.database.password}-wrong` },
    });
    const response = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(5000) });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: 'error', database: 'down' });
  });
});
