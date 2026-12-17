import { describe, expect, it, vi } from 'vitest';
import { apiBaseUrl, WebConfigError } from '../src/config';
import { checkApiHealth, fetchApiHealth } from '../src/health/api-health';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('apiBaseUrl', () => {
  it('points at the loopback address with the default port', () => {
    expect(apiBaseUrl({})).toBe('http://127.0.0.1:3001');
  });

  it('uses the API\'s port from the file', () => {
    expect(apiBaseUrl({ api: { apiPort: 4100 } })).toBe('http://127.0.0.1:4100');
  });

  it('rejects an invalid api.apiPort', () => {
    expect(() => apiBaseUrl({ api: { apiPort: 'abc' } })).toThrow(WebConfigError);
    expect(() => apiBaseUrl({ api: { apiPort: 'abc' } })).toThrow('api.apiPort');
  });
});

describe('fetchApiHealth', () => {
  it('requests /health without caching', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(200, { status: 'ok', database: 'up' }));
    await fetchApiHealth('http://127.0.0.1:3001', fetchImpl, 2000);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('http://127.0.0.1:3001/health');
    expect(init?.cache).toBe('no-store');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('reports ok for 200 with the database up', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(200, { status: 'ok', database: 'up' }));
    expect(await fetchApiHealth('http://api', fetchImpl, 2000)).toEqual({ state: 'ok' });
  });

  it('reports database_down for 503 with the database down', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(503, { status: 'error', database: 'down' }));
    expect(await fetchApiHealth('http://api', fetchImpl, 2000)).toEqual({ state: 'database_down' });
  });

  it('reports no_response when the request fails', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('fetch failed'));
    expect(await fetchApiHealth('http://api', fetchImpl, 2000)).toEqual({ state: 'unreachable', reason: 'no_response' });
  });

  it('reports timeout when the API does not answer in time', async () => {
    const fetchImpl = vi.fn<typeof fetch>((_url, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason as Error);
        });
      });
    });
    expect(await fetchApiHealth('http://api', fetchImpl, 20)).toEqual({ state: 'unreachable', reason: 'timeout' });
  });

  it.each([
    ['a non-JSON body', new Response('<html></html>', { status: 200 })],
    ['200 with the database down', jsonResponse(200, { status: 'ok', database: 'down' })],
    ['500 from another server', jsonResponse(500, { message: 'error' })],
  ])('reports unexpected_response for %s', async (_name, response) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(response);
    expect(await fetchApiHealth('http://api', fetchImpl, 2000)).toEqual({
      state: 'unreachable',
      reason: 'unexpected_response',
    });
  });
});

describe('checkApiHealth', () => {
  it('reports a wrong setting as misconfigured instead of failing the page', async () => {
    expect(await checkApiHealth({ web: { healthTimeoutMs: 5 } }, vi.fn<typeof fetch>())).toEqual({
      state: 'misconfigured', message: 'Invalid settings in backlog.config.json (see docs/settings.md): web.healthTimeoutMs must be a whole number from 100 to 60000 (ms)',
    });
  });
});
