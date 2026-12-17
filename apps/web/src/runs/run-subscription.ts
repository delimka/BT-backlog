import type { Run, RunEvent } from './run-types';

interface RunUpdates {
  event(event: RunEvent): void;
  run(run: Run): void;
  connection(message: string): void;
  opened(): void;
}

const RECONNECTING = 'Reconnecting; stored events will resume automatically';

/** Native reconnection uses Last-Event-ID. A fatal HTTP answer needs a fresh source with the same cursor. */
/** `retryMs`: the live view reconnect delay setting, also sent by the API as the stream's `retry`. */
export function subscribeToRun(runId: string, after: number, retryMs: number, updates: RunUpdates): () => void {
  let cursor = after;
  let source: EventSource;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const stop = () => {
    stopped = true;
    source.close();
    if (retry !== undefined) clearTimeout(retry);
  };
  const connect = () => {
    source = new EventSource(`/runs/${encodeURIComponent(runId)}/events/stream?after=${cursor}`);
    source.onopen = () => {
      updates.connection('Live');
      updates.opened();
    };
    source.onerror = () => {
      if (stopped) return;
      updates.connection(RECONNECTING);
      if (source.readyState === EventSource.CLOSED) {
        source.close();
        retry = setTimeout(connect, retryMs);
      }
    };
    source.addEventListener('stream-error', () => updates.connection(RECONNECTING));
    source.addEventListener('run-event', (message: MessageEvent<string>) => {
      try {
        const event = JSON.parse(message.data) as RunEvent;
        if (event.runId !== runId || !Number.isInteger(event.sequence) || event.sequence <= cursor) return;
        cursor = event.sequence;
        updates.event(event);
      } catch {
        updates.connection('An update could not be read. Reload the page to retry.');
      }
    });
    source.addEventListener('run-state', (message: MessageEvent<string>) => {
      try {
        const run = JSON.parse(message.data) as Run;
        if (run.id !== runId) return;
        updates.run(run);
        if (run.status !== 'running') stop();
      } catch {
        updates.connection('The run result could not be read. Reload the page to retry.');
      }
    });
  };
  connect();
  return stop;
}
