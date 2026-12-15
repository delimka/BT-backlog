import { describe, expect, it } from 'vitest';
import { ConfigError, readApiConfig } from '../src/config';

const complete = {
  POSTGRES_USER: 'backlog',
  POSTGRES_PASSWORD: 'example-password',
  POSTGRES_DB: 'backlog',
};

describe('readApiConfig', () => {
  it('uses default ports and connects to the database on the loopback address', () => {
    expect(readApiConfig(complete)).toEqual({
      port: 3001,
      database: {
        host: '127.0.0.1',
        port: 5433,
        user: 'backlog',
        password: 'example-password',
        database: 'backlog',
      },
      runs: { runtimeEntry: null, profile: null, timeoutSeconds: 3600 },
    });
  });

  it('reads the run settings', () => {
    const config = readApiConfig({
      ...complete,
      BT_RUNTIME_ENTRY: ' C:/dev/runtime/src/run-task.ts ',
      BT_AGENT_PROFILE: 'C:/dev/agent-config/developer.json',
      BT_RUN_TIMEOUT_SECONDS: '600',
    });
    expect(config.runs).toEqual({
      runtimeEntry: 'C:/dev/runtime/src/run-task.ts',
      profile: 'C:/dev/agent-config/developer.json',
      timeoutSeconds: 600,
    });
    expect(() => readApiConfig({ ...complete, BT_RUN_TIMEOUT_SECONDS: '0' })).toThrow('BT_RUN_TIMEOUT_SECONDS');
  });

  it('reads ports from the environment', () => {
    const config = readApiConfig({ ...complete, API_PORT: '4100', POSTGRES_PORT: '6543' });
    expect(config.port).toBe(4100);
    expect(config.database.port).toBe(6543);
  });

  it('names every missing variable without printing values', () => {
    const read = () => readApiConfig({ POSTGRES_PASSWORD: 'secret-value' });
    expect(read).toThrow(ConfigError);
    expect(read).toThrow('Missing environment variables: POSTGRES_USER, POSTGRES_DB');
    expect(read).not.toThrow(/secret-value/);
  });

  it('treats blank values as missing', () => {
    expect(() => readApiConfig({ ...complete, POSTGRES_DB: '  ' })).toThrow('POSTGRES_DB');
  });

  it.each(['abc', '70000', '-1', '3.5'])('rejects API_PORT=%s', (value) => {
    expect(() => readApiConfig({ ...complete, API_PORT: value })).toThrow('API_PORT must be a port number');
  });
});
