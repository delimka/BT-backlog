import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chat, HelperError, type ChatRequest } from '../../src/helper/ollama-client';
import { HANDOFF_DRAFT, startFakeOllama, SUMMARY_TEXT, type FakeOllama } from '../fixtures/fake-ollama.mjs';

// The Ollama client (task 013) against a fake Ollama server: every outcome the page tells apart.
let ollama: FakeOllama;

beforeAll(async () => {
  ollama = await startFakeOllama();
});

afterAll(async () => {
  await ollama.close();
});

function request(model: string, overrides: Partial<ChatRequest> = {}): ChatRequest {
  return {
    baseUrl: ollama.url, model, messages: [{ role: 'user', content: 'Summarize' }], contextTokens: 4096, maxOutputTokens: 64,
    timeoutMs: 5000, signal: new AbortController().signal, ...overrides,
  };
}

async function failure(promise: Promise<unknown>): Promise<HelperError> {
  const error = await promise.then(() => undefined, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(HelperError);
  return error as HelperError;
}

/** A loopback port nothing listens on. */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

describe('Ollama chat client', () => {
  it('reads a streamed answer, sends the context and output limits, and reports progress', async () => {
    const progress: number[] = [];
    const result = await chat(request('qwen2.5-coder:7b', { onProgress: (tokens) => progress.push(tokens) }));
    expect(result.text).toBe(SUMMARY_TEXT);
    expect(result.cutAtLimit).toBe(false);
    expect(result.outputTokens).toBe(progress.at(-1));
    expect(progress[0]).toBe(1);
    expect(ollama.requests.at(-1)).toMatchObject({ model: 'qwen2.5-coder:7b', stream: true, options: { num_ctx: 4096, num_predict: 64 } });
    expect(ollama.requests.at(-1)).not.toHaveProperty('format');
  });

  it('sends a JSON schema when one is given', async () => {
    const result = await chat(request('qwen2.5-coder:7b', { format: { type: 'object' } }));
    expect(JSON.parse(result.text)).toEqual(HANDOFF_DRAFT);
    expect(ollama.requests.at(-1)).toMatchObject({ format: { type: 'object' } });
  });

  it('tells an unreachable server apart', async () => {
    const error = await failure(chat(request('any', { baseUrl: `http://127.0.0.1:${await closedPort()}` })));
    expect(error.code).toBe('unreachable');
    expect(error.message).toContain('Ollama is not reachable');
  });

  it('tells a model that is not installed apart and names the pull command', async () => {
    const error = await failure(chat(request('missing')));
    expect(error.code).toBe('model_missing');
    expect(error.message).toContain('ollama pull missing');
  });

  it('stops at the time limit', async () => {
    const error = await failure(chat(request('hold', { timeoutMs: 200 })));
    expect(error.code).toBe('timeout');
    await expect.poll(() => ollama.holding()).toBe(false);
  });

  it('stops when the owner cancels, and closes the connection', async () => {
    const abort = new AbortController();
    const pending = chat(request('hold', { signal: abort.signal }));
    await expect.poll(() => ollama.holding()).toBe(true);
    abort.abort();
    const error = await failure(pending);
    expect(error.code).toBe('cancelled');
    await expect.poll(() => ollama.holding()).toBe(false);
  });

  it('refuses an answer that is not JSON lines or ends before it is done', async () => {
    expect((await failure(chat(request('garbled')))).code).toBe('malformed');
    expect((await failure(chat(request('cut')))).code).toBe('malformed');
  });

  it('refuses a redirect instead of following it', async () => {
    // A local server that sends every request on to the fake Ollama: following it would reach another address.
    const redirecting = createHttpServer((incoming, response) => {
      incoming.resume();
      response.writeHead(307, { location: `${ollama.url}/api/chat` }).end();
    });
    await new Promise<void>((resolve) => redirecting.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = redirecting.address() as { port: number };
      const before = ollama.requests.length;
      const error = await failure(chat(request('qwen2.5-coder:7b', { baseUrl: `http://127.0.0.1:${port}` })));
      expect(error.code).toBe('failed');
      expect(error.message).toContain('redirect');
      expect(ollama.requests.length).toBe(before);
    } finally {
      await new Promise<void>((resolve) => redirecting.close(() => resolve()));
    }
  });

  it('reports an error Ollama sends in the middle of the answer', async () => {
    const error = await failure(chat(request('failing')));
    expect(error.code).toBe('failed');
    expect(error.message).toContain('model runner has unexpectedly stopped');
  });
});
