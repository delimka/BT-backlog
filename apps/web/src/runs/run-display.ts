import type { Run, RunEvent } from './run-types';

export const providerName = (value: string) => value === 'claude' ? 'Claude' : value === 'codex' ? 'Codex' : value;
export const RUN_STATUS = { running: 'Running', succeeded: 'Succeeded', failed: 'Failed' } as const;
const text = (value: unknown) => typeof value === 'string' ? value : '';

/** Use the versioned runtime fields; raw or future-schema events remain visible without interpreting them. */
export function eventDescription(event: RunEvent): string {
  if (!event.readable || event.schemaVersion !== 'bt-run-events/1') return `Unreadable event (${event.schemaVersion})`;
  const p = event.payload;
  const provider = providerName(text(p.provider));
  switch (event.type) {
    case 'run.started': return 'Run started';
    case 'attempt.started': return `${provider} started attempt ${typeof p.attempt === 'number' ? p.attempt : '?'}`;
    case 'attempt.skipped': return `${provider} skipped: ${text(p.reason)}`;
    case 'progress': return `${provider}: ${text(p.text)}`;
    case 'quota': return `${provider} usage (${text(p.window)}): ${typeof p.used === 'number' ? Math.round(p.used * 100) : '?'}%`;
    case 'provider.switched': {
      const reason = text(p.reason);
      const explanation = reason === 'quota_threshold' ? 'usage threshold reached' : reason === 'quota' ? 'usage limit reached' : reason;
      const detail = text(p.detail);
      return `Provider switch: ${providerName(text(p.from))} stopped (${explanation}${detail && detail !== explanation ? `; ${detail}` : ''}); ${providerName(text(p.to))} continues.`;
    }
    case 'attempt.finished': return `${provider} attempt finished: ${text(p.outcome)}`;
    case 'run.finished': return `Run finished: ${text(p.status)} (exit ${String(p.exit_code)})`;
    case 'run.failed': return `Run failed: ${text(p.error)}`;
    default: return event.type;
  }
}

export function runProgress(run: Run, events: RunEvent[]): { provider: string; step: string } {
  let provider: string = run.provider;
  let step = 'Waiting for the runtime';
  for (const event of events) {
    if (!event.readable || event.schemaVersion !== 'bt-run-events/1') continue;
    if (event.type === 'attempt.started' || event.type === 'progress') {
      if (event.payload.provider === 'claude' || event.payload.provider === 'codex') provider = event.payload.provider;
      step = event.type === 'progress' ? text(event.payload.text) : `Starting ${providerName(provider)}`;
    }
    if (event.type === 'provider.switched') {
      if (event.payload.to === 'claude' || event.payload.to === 'codex') provider = event.payload.to;
      step = eventDescription(event);
    }
  }
  if (run.status !== 'running') return { provider: providerName(run.provider), step: RUN_STATUS[run.status] };
  return { provider: providerName(provider), step };
}

export function elapsedTime(run: Run, now: number): string {
  const seconds = Math.max(0, Math.floor(((run.finishedAt === null ? now : Date.parse(run.finishedAt)) - Date.parse(run.startedAt)) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m ${seconds % 60}s`;
}
