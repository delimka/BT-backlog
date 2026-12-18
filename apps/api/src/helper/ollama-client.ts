/**
 * Calls a local Ollama server's chat endpoint with the built-in `fetch` (task 013). Framework-free, so tests drive
 * it against a fake HTTP server. Every failure becomes a `HelperError` with a code the page can explain: the server
 * not reachable, the model not installed, the time limit, the owner's cancel, an answer that is not what Ollama
 * documents, or another error Ollama reported.
 */

export type HelperErrorCode = 'unreachable' | 'model_missing' | 'timeout' | 'cancelled' | 'malformed' | 'failed';

export class HelperError extends Error {
  override name = 'HelperError';

  constructor(
    readonly code: HelperErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** Ollama's chat endpoint below the configured address (Ollama API: `POST /api/chat`). */
const CHAT_PATH = '/api/chat';

export interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

export interface ChatRequest {
  baseUrl: string;
  model: string;
  messages: ChatMessage[];
  /** Ollama `options.num_ctx`. */
  contextTokens: number;
  /** Ollama `options.num_predict`. */
  maxOutputTokens: number;
  /** A JSON schema the answer must follow (Ollama structured outputs); plain text without one. */
  format?: Record<string, unknown> | undefined;
  timeoutMs: number;
  /** Aborted when the owner cancels. */
  signal: AbortSignal;
  /** Called with the number of answer pieces received so far; Ollama streams about one token per piece. */
  onProgress?: (outputTokens: number) => void;
  fetchImpl?: typeof fetch;
}

export interface ChatResult {
  text: string;
  /** Tokens the model generated, as Ollama counted them (`eval_count`), or the pieces received. */
  outputTokens: number;
  /** Whether the answer stopped at the output limit (`done_reason: "length"`). */
  cutAtLimit: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Why a request or a read ended early: the owner's cancel, the time limit, or the server. */
function interrupted(error: unknown, cancel: AbortSignal, timeout: AbortSignal, timeoutMs: number, what: string): HelperError {
  if (cancel.aborted) return new HelperError('cancelled', 'Cancelled by the owner.');
  if (timeout.aborted) return new HelperError('timeout', `The local model did not finish within ${timeoutMs} ms.`);
  const detail = error instanceof Error && error.cause instanceof Error ? error.cause.message : error instanceof Error ? error.message : String(error);
  return new HelperError('unreachable', `${what}: ${detail}`);
}

/** Ollama's own error text from an error answer, or the HTTP status. */
async function errorText(response: Response): Promise<string> {
  const text = await response.text().catch(() => '');
  try {
    const body: unknown = JSON.parse(text);
    if (isRecord(body) && typeof body['error'] === 'string') return body['error'];
  } catch {
    // Not JSON: the status says enough.
  }
  return `Ollama answered with status ${response.status}`;
}

/** Sends one chat request and reads the streamed answer to the end. */
export async function chat(request: ChatRequest): Promise<ChatResult> {
  const fetchImpl = request.fetchImpl ?? fetch;
  const timeout = AbortSignal.timeout(request.timeoutMs);
  const signal = AbortSignal.any([request.signal, timeout]);
  const body = {
    model: request.model,
    messages: request.messages,
    stream: true,
    options: { num_ctx: request.contextTokens, num_predict: request.maxOutputTokens },
    ...(request.format === undefined ? {} : { format: request.format }),
  };
  let response: Response;
  try {
    response = await fetchImpl(`${request.baseUrl}${CHAT_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      // Never follow a redirect: it could send the request to an address the URL setting does not allow.
      redirect: 'manual',
      signal,
    });
  } catch (error) {
    throw interrupted(error, request.signal, timeout, request.timeoutMs, `Ollama is not reachable at ${request.baseUrl}`);
  }
  if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
    await response.body?.cancel().catch(() => undefined);
    throw new HelperError('failed', `The server at ${request.baseUrl} answered with a redirect, which the helper does not follow: set the Ollama address itself.`);
  }
  if (!response.ok) {
    const message = await errorText(response);
    // Ollama answers 404 for a model that is not pulled ("model 'x' not found").
    if (response.status === 404) throw new HelperError('model_missing', `The model ${request.model} is not installed: run "ollama pull ${request.model}". Ollama said: ${message}`);
    throw new HelperError('failed', `Ollama could not answer: ${message}`);
  }
  if (response.body === null) throw new HelperError('malformed', 'Ollama sent an empty answer.');

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let text = '';
  let pieces = 0;
  const line = (raw: string): ChatResult | undefined => {
    if (raw.trim() === '') return undefined;
    let chunk: unknown;
    try {
      chunk = JSON.parse(raw);
    } catch {
      throw new HelperError('malformed', 'Ollama sent a line that is not JSON.');
    }
    if (!isRecord(chunk)) throw new HelperError('malformed', 'Ollama sent a line that is not a JSON object.');
    if (typeof chunk['error'] === 'string') throw new HelperError('failed', `Ollama stopped with an error: ${chunk['error']}`);
    const message = chunk['message'];
    const content = isRecord(message) ? message['content'] : undefined;
    if (content !== undefined && typeof content !== 'string') throw new HelperError('malformed', 'Ollama sent a message without text.');
    if (content !== undefined && content !== '') {
      text += content;
      pieces += 1;
      request.onProgress?.(pieces);
    }
    if (chunk['done'] !== true) return undefined;
    const counted = chunk['eval_count'];
    return {
      text,
      outputTokens: typeof counted === 'number' && Number.isSafeInteger(counted) ? counted : pieces,
      cutAtLimit: chunk['done_reason'] === 'length',
    };
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let end: number;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const result = line(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        if (result !== undefined) return result;
      }
    }
  } catch (error) {
    if (error instanceof HelperError) throw error;
    throw interrupted(error, request.signal, timeout, request.timeoutMs, 'The connection to Ollama broke');
  } finally {
    reader.cancel().catch(() => undefined);
  }
  const last = line(buffer);
  if (last !== undefined) return last;
  throw new HelperError('malformed', 'Ollama ended the answer before it was finished.');
}
