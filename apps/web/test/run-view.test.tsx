import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RunView } from '../src/runs/RunView';
import type { Run, RunEvent } from '../src/runs/run-types';

class Source {
  static CLOSED = 2;
  static instances: Source[] = [];
  readyState = 1;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  close = vi.fn();
  listeners = new Map<string, (event: MessageEvent<string>) => void>();
  constructor(readonly url: string) { Source.instances.push(this); }
  addEventListener(type: string, handler: (event: MessageEvent<string>) => void) { this.listeners.set(type, handler); }
  emit(type: string, data: unknown) { this.listeners.get(type)?.(new MessageEvent(type, { data: JSON.stringify(data) })); }
}
const RUN: Run = {
  id: '7', taskId: '4', projectId: '2', origin: 'app', externalRunId: null, providerOrder: ['claude', 'codex'],
  permissionProfile: 'runtime default', permissions: null, lastEventAt: null, startProvider: 'claude', provider: 'claude', status: 'running',
  startedAt: '2026-12-15T10:00:00Z', finishedAt: null, finalMessage: null, commits: [], failureReason: null, warnings: [], quotaThreshold: 85, quotaThresholdSource: 'app',
  summary: null, summaryModel: null, summaryAt: null,
};
function event(sequence: number, type: string, payload: Record<string, unknown>): RunEvent {
  return { runId: '7', sequence, schemaVersion: 'bt-run-events/1', readable: true, type, payload, eventTime: RUN.startedAt };
}
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); Source.instances = []; });

it('loads a finished run from stored events without opening a stream and shows result and commits', () => {
  vi.stubGlobal('EventSource', Source);
  render(<RunView initialRun={{ ...RUN, provider: 'codex', status: 'succeeded', finishedAt: '2026-12-15T10:00:12Z', finalMessage: 'Ready to review', commits: ['abc123 Add view'] }} initialEvents={[
    event(1, 'provider.switched', { from: 'claude', to: 'codex', reason: 'quota_threshold', detail: 'seven_day 88% used (threshold 85%)' }),
  ]} retryMs={1000} />);
  expect(screen.getByText('Succeeded')).toBeDefined();
  expect(screen.getByText('Ready to review')).toBeDefined();
  expect(screen.getByText('abc123 Add view')).toBeDefined();
  expect(screen.getByText('12s')).toBeDefined();
  expect(screen.getByText(/claude stopped.*seven_day 88%.*codex continues/i)).toBeDefined();
  expect(Source.instances).toHaveLength(0);
});

it('shows the warnings the task file gave', () => {
  vi.stubGlobal('EventSource', Source);
  const warning = "The task file's handoff is malformed (no \"## Handoff\" section); the handoff was not stored and the previous one is kept.";
  render(<RunView initialRun={{ ...RUN, status: 'succeeded', finishedAt: '2026-12-15T10:00:12Z', warnings: [warning] }} initialEvents={[]} retryMs={1000} />);
  const section = screen.getByRole('region', { name: 'Warnings' });
  expect(within(section).getByText(warning)).toBeDefined();
});

it('shows no warnings section when there are none', () => {
  vi.stubGlobal('EventSource', Source);
  render(<RunView initialRun={{ ...RUN, status: 'succeeded', finishedAt: '2026-12-15T10:00:12Z' }} initialEvents={[]} retryMs={1000} />);
  expect(screen.queryByRole('region', { name: 'Warnings' })).toBeNull();
});

it('updates the step and provider, deduplicates replayed events, and closes on the final stored state', () => {
  vi.stubGlobal('EventSource', Source);
  const first = event(1, 'progress', { provider: 'claude', text: 'Read files' });
  render(<RunView initialRun={RUN} initialEvents={[first]} retryMs={1000} />);
  const source = Source.instances[0]!;
  expect(source.url).toBe('/runs/7/events/stream?after=1');
  act(() => {
    source.emit('run-event', first);
    source.emit('run-event', event(2, 'provider.switched', { from: 'claude', to: 'codex', reason: 'quota', detail: 'usage limit reached' }));
    source.emit('run-event', event(3, 'progress', { provider: 'codex', text: 'Run checks' }));
  });
  expect(within(screen.getByRole('list', { name: 'Run events' })).getAllByRole('listitem')).toHaveLength(3);
  expect(screen.getByRole('status').textContent).toContain('Run checks');
  expect(screen.getByRole('status').textContent).toContain('Codex');
  act(() => source.emit('run-state', { ...RUN, provider: 'codex', status: 'failed', finishedAt: '2026-12-15T10:00:15Z', failureReason: 'The runtime crashed' }));
  expect(screen.getByText('The runtime crashed')).toBeDefined();
  expect(screen.getByText('Failed')).toBeDefined();
  expect(source.close).toHaveBeenCalled();
});

it('ticks elapsed time while running and releases the subscription on unmount', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-15T10:00:05Z'));
  vi.stubGlobal('EventSource', Source);
  const view = render(<RunView initialRun={RUN} initialEvents={[]} retryMs={1000} />);
  act(() => Source.instances[0]!.onopen?.());
  expect(screen.getByText('5s')).toBeDefined();
  await act(() => vi.advanceTimersByTime(2000));
  expect(screen.getByText('7s')).toBeDefined();
  act(() => Source.instances[0]!.onerror?.());
  expect(screen.getByRole('status').textContent).toContain('Reconnecting');
  view.unmount();
  expect(Source.instances[0]!.close).toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it('retries a closed HTTP stream from its latest sequence and cancels that retry on unmount', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('EventSource', Source);
  const view = render(<RunView initialRun={RUN} initialEvents={[]} retryMs={1000} />);
  const source = Source.instances[0]!;
  act(() => {
    source.emit('run-event', event(2, 'progress', { provider: 'claude', text: 'Read files' }));
    source.readyState = Source.CLOSED;
    source.onerror?.();
  });
  await act(() => vi.advanceTimersByTime(1000));
  expect(Source.instances[1]?.url).toBe('/runs/7/events/stream?after=2');
  act(() => { Source.instances[1]!.readyState = Source.CLOSED; Source.instances[1]!.onerror?.(); });
  view.unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it('states that an external run was started outside the app, with its folder, last event and permissions', () => {
  vi.stubGlobal('EventSource', Source);
  render(<RunView initialRun={{ ...RUN, origin: 'external', externalRunId: '011-external-runs-2', taskId: null, status: 'failed',
    finishedAt: '2026-12-15T10:05:00Z', lastEventAt: '2026-12-15T10:01:00Z', providerOrder: ['codex', 'claude'], permissionProfile: 'backlog-developer', quotaThreshold: null, quotaThresholdSource: null,
    permissions: { network: 'closed', writeDirs: ['C:/repo'] },
    failureReason: 'The external run ended without a final event. The last event time is shown above.' }} initialEvents={[]} retryMs={1000} />);
  expect(screen.getByText(/Started outside the app/)).toBeDefined();
  expect(screen.getByText('011-external-runs-2')).toBeDefined();
  expect(screen.getByText(/not linked to a task/)).toBeDefined();
  expect(screen.getByText('Last event')).toBeDefined();
  expect(screen.getByText('Codex, Claude')).toBeDefined();
  expect(screen.getByText('backlog-developer')).toBeDefined();
  expect(screen.getByText('C:/repo')).toBeDefined();
  expect(screen.getByText(/ended without a final event/)).toBeDefined();
  expect(screen.getByText('Set by the run\'s own profile or command line')).toBeDefined();
});

it.each([
  [70, 'app', '70% (app setting)'],
  [95, 'profile', '95% (agent profile)'],
  [null, 'runtime', 'The runtime\'s default'],
  [null, null, 'Not recorded (run started before task 012)'],
] as const)('shows the usage threshold an app run used (%s, %s) and who set it', (quotaThreshold, quotaThresholdSource, shown) => {
  vi.stubGlobal('EventSource', Source);
  render(<RunView initialRun={{ ...RUN, status: 'succeeded', finishedAt: '2026-12-15T10:00:12Z', quotaThreshold, quotaThresholdSource }} initialEvents={[]} retryMs={1000} />);
  expect(screen.getByText('Usage threshold')).toBeDefined();
  expect(screen.getByText(shown)).toBeDefined();
});

it('does not show the external notice or last event for a run the app started', () => {
  vi.stubGlobal('EventSource', Source);
  render(<RunView initialRun={{ ...RUN, status: 'succeeded', finishedAt: '2026-12-15T10:00:12Z', lastEventAt: '2026-12-15T10:00:10Z' }} initialEvents={[]} retryMs={1000} />);
  expect(screen.queryByText(/Started outside the app/)).toBeNull();
  expect(screen.queryByText('Last event')).toBeNull();
});
