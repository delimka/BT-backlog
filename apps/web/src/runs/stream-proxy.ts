import { apiBaseUrl, webSettings, type WebConfigRoot } from '../config';

/** Stream the API response without buffering. Cancellation at either browser boundary closes upstream. */
export async function proxyRunStream(request: Request, id: string, fetchImpl: typeof fetch = fetch, config?: WebConfigRoot): Promise<Response> {
  let settings: ReturnType<typeof webSettings>;
  let baseUrl: string;
  try {
    settings = webSettings(config);
    baseUrl = apiBaseUrl(config);
  } catch {
    return Response.json({ message: 'The web app\'s settings are invalid; see docs/settings.md.' }, { status: 503 });
  }
  const upstreamAbort = new AbortController();
  const abort = () => upstreamAbort.abort();
  request.signal.addEventListener('abort', abort, { once: true });
  const lifetime = setTimeout(abort, settings.streamLifetimeMs);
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
    connect = setTimeout(abort, settings.streamConnectTimeoutMs);
    if (request.signal.aborted) abort();
    const upstream = await fetchImpl(`${baseUrl}/runs/${encodeURIComponent(id)}/events/stream?after=${encodeURIComponent(after)}`, {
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
