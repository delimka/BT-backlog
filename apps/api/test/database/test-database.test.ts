import { createServer, connect, type AddressInfo, type Server, type Socket } from 'node:net';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ApiConfig } from '../../src/config';
import { readTestSettings, TEST_SETTINGS } from '../support/test-run-settings.mjs';
import { requireTestDatabase, waitForDatabase } from '../support/test-database';

// Task 016 (QA 013 N1): the first test files after `docker compose up` failed with `timeout expired` because the
// database reported healthy before it answered every connection. The helper now waits until `SELECT 1` works.

describe('test settings', () => {
  it('uses the defaults when no variable is set', () => {
    expect(readTestSettings({})).toEqual({
      databaseReadyTimeoutMs: 30_000,
      databaseReadyIntervalMs: 500,
      databaseTimeoutMs: 15_000,
      apiTestTimeoutMs: 15_000,
      apiHookTimeoutMs: 120_000,
      apiMaxWorkers: null,
      scriptsTestTimeoutMs: 120_000,
    });
  });

  it('reads a variable and refuses an invalid one, naming it without its value', () => {
    expect(readTestSettings({ BT_TEST_DB_READY_TIMEOUT_MS: '45000', BT_TEST_API_MAX_WORKERS: ' 2 ' })).toMatchObject({
      databaseReadyTimeoutMs: 45_000,
      apiMaxWorkers: 2,
    });
    for (const value of ['-1', '1.5', 'ten', '0']) {
      expect(() => readTestSettings({ BT_TEST_API_MAX_WORKERS: value })).toThrow(/BT_TEST_API_MAX_WORKERS must be a whole number/);
    }
    expect(() => readTestSettings({ BT_TEST_DB_TIMEOUT_MS: '99999999' })).toThrow(/^(?!.*99999999).*BT_TEST_DB_TIMEOUT_MS/);
  });

  it('gives every setting its own variable', () => {
    const variables = Object.values(TEST_SETTINGS).map((spec) => spec.env);
    expect(new Set(variables).size).toBe(variables.length);
  });
});

describe('waiting for the database', () => {
  let config: ApiConfig;
  const servers: Server[] = [];
  const sockets: Socket[] = [];

  beforeAll(async () => {
    config = await requireTestDatabase(__dirname);
  });

  afterEach(async () => {
    sockets.splice(0).forEach((socket) => socket.destroy());
    await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
  });

  /** A free loopback port that nothing listens on yet. */
  async function freePort(): Promise<number> {
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const { port } = probe.address() as AddressInfo;
    await new Promise((resolve) => probe.close(resolve));
    return port;
  }

  /** Forwards `port` to the test database, as a database that starts listening only after `delayMs`. */
  function forwardLater(port: number, delayMs: number) {
    setTimeout(() => {
      const server = createServer((client) => {
        const upstream = connect(config.database.port, config.database.host);
        sockets.push(client, upstream);
        client.pipe(upstream).pipe(client);
        const close = () => { client.destroy(); upstream.destroy(); };
        client.on('error', close);
        upstream.on('error', close);
      });
      servers.push(server);
      server.listen(port, '127.0.0.1');
    }, delayMs);
  }

  const at = (port: number, password = config.database.password): ApiConfig => ({
    ...config,
    database: { ...config.database, host: '127.0.0.1', port, password },
  });

  it('waits until a database that starts late answers', async () => {
    const port = await freePort();
    forwardLater(port, 1000);
    const started = Date.now();
    await waitForDatabase(at(port), { databaseReadyTimeoutMs: 10_000, databaseReadyIntervalMs: 100 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
  });

  it('gives up after the ready timeout and says how many attempts it made', async () => {
    const port = await freePort();
    const started = Date.now();
    await expect(waitForDatabase(at(port), { databaseReadyTimeoutMs: 600, databaseReadyIntervalMs: 100 })).rejects.toThrow(
      /after [2-9] attempts/,
    );
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('fails at once on a wrong password instead of waiting', async () => {
    const started = Date.now();
    await expect(
      waitForDatabase(at(config.database.port, `${config.database.password}-wrong`), { databaseReadyTimeoutMs: 10_000, databaseReadyIntervalMs: 100 }),
    ).rejects.toThrow(/after 1 attempt\)/);
    expect(Date.now() - started).toBeLessThan(5000);
  });
});
