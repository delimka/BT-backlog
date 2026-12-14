/** What the home page knows about the API, derived from `GET /health`. */
export type ApiHealth =
  | { state: 'ok' }
  | { state: 'database_down' }
  | { state: 'misconfigured' }
  | { state: 'unreachable'; reason: 'timeout' | 'no_response' | 'unexpected_response' };

export const API_HEALTH_TIMEOUT_MS = 2000;
const DEFAULT_API_PORT = 3001;

/** A setting in the root .env that the web app cannot use. */
export class ApiConfigError extends Error {
  override name = 'ApiConfigError';
}

/** The API listens on the loopback interface only (see apps/api/src/config.ts). */
export function apiBaseUrl(env: Record<string, string | undefined>): string {
  const raw = env.API_PORT?.trim();
  const port = raw === undefined || raw === '' ? DEFAULT_API_PORT : Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ApiConfigError('API_PORT must be a port number between 1 and 65535');
  }
  return `http://127.0.0.1:${port}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

export async function fetchApiHealth(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = API_HEALTH_TIMEOUT_MS,
): Promise<ApiHealth> {
  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl}/health`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    // Checked by name: the DOMException class differs between runtimes (Node, browser, test DOM).
    const timedOut = isRecord(error) && error.name === 'TimeoutError';
    return { state: 'unreachable', reason: timedOut ? 'timeout' : 'no_response' };
  }

  const body = await readJson(response);
  if (!isRecord(body)) {
    return { state: 'unreachable', reason: 'unexpected_response' };
  }
  if (response.status === 200 && body.status === 'ok' && body.database === 'up') {
    return { state: 'ok' };
  }
  if (response.status === 503 && body.database === 'down') {
    return { state: 'database_down' };
  }
  return { state: 'unreachable', reason: 'unexpected_response' };
}

/** Health as the home page shows it. A wrong API_PORT is reported as a state, not thrown, so the page still renders. */
export async function checkApiHealth(
  env: Record<string, string | undefined>,
  fetchImpl: typeof fetch = fetch,
): Promise<ApiHealth> {
  let baseUrl: string;
  try {
    baseUrl = apiBaseUrl(env);
  } catch (error) {
    if (error instanceof ApiConfigError) {
      return { state: 'misconfigured' };
    }
    throw error;
  }
  return fetchApiHealth(baseUrl, fetchImpl);
}
