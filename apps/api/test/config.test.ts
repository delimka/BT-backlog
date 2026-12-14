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
    });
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
