import { apiBaseUrl } from '../health/api-health';

/** Stream the API response without buffering. Cancellation at either browser boundary closes upstream. */
export async function proxyRunStream(request: Request, id: string, fetchImpl: typeof fetch = fetch): Promise<Response> {
  const upstreamAbort = new AbortController();
  const abort = () => upstreamAbort.abort();
  request.signal.addEventListener('abort', abort, { once: true });
  const lifetime = setTimeout(abort, 65_000);
  const cleanup = () => {
    clearTimeout(lifetime);
    request.signal.removeEventListener('abort', abort);
    upstreamAbort.abort();
  };
  let connect: ReturnType<typeof setTimeout> | undefined;
  try {
    const url = new URL(request.url);
    const after = url.searchParams.get('after') ?? '0';
    const lastId = request.headers.get('last-event-id');
    connect = setTimeout(abort, 5000);
    if (request.signal.aborted) abort();
    const upstream = await fetchImpl(`${apiBaseUrl(process.env)}/runs/${encodeURIComponent(id)}/events/stream?after=${encodeURIComponent(after)}`, {
      cache: 'no-store',
      headers: lastId === null ? {} : { 'Last-Event-ID': lastId },
      signal: upstreamAbort.signal,
    });
    clearTimeout(connect);
    if (!upstream.ok || upstream.body === null) {
      cleanup();
      return Response.json({ message: 'Live updates are unavailable. Reload the run to retry.' }, { status: upstream.ok ? 502 : upstream.status });
    }
    const reader = upstream.body.getReader();
    return new Response(new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const result = await reader.read();
          if (result.done) { cleanup(); controller.close(); }
          else controller.enqueue(result.value);
        } catch (error) {
          cleanup();
          controller.error(error);
        }
      },
      async cancel() {
        cleanup();
        await reader.cancel().catch(() => undefined);
      },
    }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' } });
  } catch {
    cleanup();
    return Response.json({ message: 'The API is not reachable. Live updates will retry.' }, { status: 503 });
  } finally {
    if (connect !== undefined) clearTimeout(connect);
  }
}
