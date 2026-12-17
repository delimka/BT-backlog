import { apiBaseUrl, WebConfigError, webSettings, type WebConfigRoot } from '../config';

/** What the home page knows about the API, derived from `GET /health`. */
export type ApiHealth =
  | { state: 'ok' }
  | { state: 'database_down' }
  | { state: 'misconfigured'; message: string }
  | { state: 'unreachable'; reason: 'timeout' | 'no_response' | 'unexpected_response' };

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
  fetchImpl: typeof fetch,
  timeoutMs: number,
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

/** Health as the home page shows it. A wrong setting is reported as a state, not thrown, so the page still renders. */
export async function checkApiHealth(config?: WebConfigRoot, fetchImpl: typeof fetch = fetch): Promise<ApiHealth> {
  let baseUrl: string;
  let timeoutMs: number;
  try {
    baseUrl = apiBaseUrl(config);
    timeoutMs = webSettings(config).healthTimeoutMs;
  } catch (error) {
    if (error instanceof WebConfigError) {
      return { state: 'misconfigured', message: error.message };
    }
    throw error;
  }
  return fetchApiHealth(baseUrl, fetchImpl, timeoutMs);
}
