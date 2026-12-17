// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { proxyRunStream } from '../src/runs/stream-proxy';

afterEach(() => vi.useRealTimers());

it('forwards the reconnect cursor without buffering, and cancels upstream when the reader closes', async () => {
  let signal: AbortSignal | undefined;
  const cancel = vi.fn();
  const fetcher = vi.fn<typeof fetch>().mockImplementation((_url, options) => {
    signal = options?.signal ?? undefined;
    return Promise.resolve(new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode('id: 4\ndata: new\n\n')); }, cancel,
    })));
  });
  const response = await proxyRunStream(new Request('http://localhost/runs/7/events/stream?after=1', {
    headers: { 'Last-Event-ID': '3' },
  }), '7', fetcher);
  expect(fetcher.mock.calls[0]?.[0]).toBe('http://127.0.0.1:3001/runs/7/events/stream?after=1');
  expect(fetcher.mock.calls[0]?.[1]?.headers).toEqual({ 'Last-Event-ID': '3' });
  const reader = response.body!.getReader();
  expect(new TextDecoder().decode((await reader.read()).value)).toContain('id: 4');
  await reader.cancel();
  expect(signal?.aborted).toBe(true);
  expect(cancel).toHaveBeenCalled();
});

it('aborts upstream on browser disconnect and preserves an HTTP failure before streaming', async () => {
  const controller = new AbortController();
  let upstreamSignal: AbortSignal | undefined;
  const fetcher = vi.fn<typeof fetch>().mockImplementation((_url, options) => {
    upstreamSignal = options?.signal ?? undefined;
    return Promise.resolve(new Response(new ReadableStream<Uint8Array>()));
  });
  const response = await proxyRunStream(new Request('http://localhost/runs/7/events/stream', { signal: controller.signal }), '7', fetcher);
  controller.abort();
  expect(upstreamSignal?.aborted).toBe(true);
  await response.body!.cancel();
  const notFound = await proxyRunStream(new Request('http://localhost/runs/999/events/stream'), '999', vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 404 })));
  expect(notFound.status).toBe(404);
});

it('times out a connection that never answers, after the configured time', async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn<typeof fetch>().mockImplementation((_url, options) => new Promise((_resolve, reject) => {
    options!.signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  }));
  const pending = proxyRunStream(new Request('http://localhost/runs/7/events/stream'), '7', fetcher, { BT_WEB_STREAM_CONNECT_TIMEOUT_MS: '300' });
  await vi.advanceTimersByTimeAsync(299);
  expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect((await pending).status).toBe(503);
  expect(vi.getTimerCount()).toBe(0);
});
