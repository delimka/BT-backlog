'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { formatTime } from '../backlog/time';
import { elapsedTime, eventDescription, providerName, RUN_STATUS, runProgress } from './run-display';
import type { Run, RunEvent } from './run-types';
import { subscribeToRun } from './run-subscription';

/** A permission value from the runtime's `run.started`: lists joined, objects as JSON. */
function permissionText(value: unknown): string {
  if (value === null || value === undefined) return 'not set';
  if (Array.isArray(value)) return value.length === 0 ? 'none' : value.map((item) => (typeof item === 'string' ? item : JSON.stringify(item))).join(', ');
  return typeof value === 'string' ? value : JSON.stringify(value);
}

const THRESHOLD_SOURCE = { app: 'app setting', profile: 'agent profile' } as const;

/** The threshold the run used and who set it. */
function thresholdText(run: Pick<Run, 'quotaThreshold' | 'quotaThresholdSource'>, external: boolean): string {
  if (run.quotaThresholdSource === 'runtime') return 'The runtime\'s default';
  if (run.quotaThreshold === null) return external ? 'Set by the run\'s own profile or command line' : 'Not recorded (run started before task 012)';
  return run.quotaThresholdSource === null ? `${run.quotaThreshold}%` : `${run.quotaThreshold}% (${THRESHOLD_SOURCE[run.quotaThresholdSource]})`;
}

/** `children` is shown after the result of a finished run (the local model's summary). */
export function RunView({ initialRun, initialEvents, retryMs, children }: { initialRun: Run; initialEvents: RunEvent[]; retryMs: number; children?: ReactNode }) {
  const [run, setRun] = useState(initialRun);
  const [events, setEvents] = useState(initialEvents);
  // Match server markup on hydration, then tick from the browser clock.
  const [now, setNow] = useState(Date.parse(initialRun.startedAt));
  const [connection, setConnection] = useState('Connecting');
  const initialCursor = initialEvents.at(-1)?.sequence ?? 0;

  useEffect(() => {
    if (initialRun.status !== 'running') return;
    const clock = setInterval(() => setNow(Date.now()), 1000);
    const unsubscribe = subscribeToRun(initialRun.id, initialCursor, retryMs, {
      event(event) {
        setEvents((previous) => [...previous, event]);
        setNow(Date.now());
      },
      run(current) {
        setRun(current);
        if (current.status !== 'running') clearInterval(clock);
      },
      connection: setConnection,
      opened: () => setNow(Date.now()),
    });
    return () => { unsubscribe(); clearInterval(clock); };
  }, [initialRun.id, initialRun.status, initialCursor, retryMs]);

  const progress = runProgress(run, events);
  const external = run.origin === 'external';
  return (
    <>
      {external ? (
        <p className="notice">
          Started outside the app, from run folder <code>{run.externalRunId}</code>. The app follows its events; stop or
          change it where it was started.{run.taskId === null ? ' Its task file is not imported, so it is not linked to a task.' : ''}
        </p>
      ) : null}
      <dl className="run-summary">
        <div><dt>Status</dt><dd>{RUN_STATUS[run.status]}</dd></div>
        <div><dt>Current provider</dt><dd>{progress.provider}</dd></div>
        <div><dt>Elapsed time</dt><dd suppressHydrationWarning>{elapsedTime(run, now)}</dd></div>
        <div><dt>Started</dt><dd><time dateTime={run.startedAt}>{formatTime(run.startedAt)}</time></dd></div>
        {external && run.lastEventAt !== null ? <div><dt>Last event</dt><dd><time dateTime={run.lastEventAt}>{formatTime(run.lastEventAt)}</time></dd></div> : null}
        {run.providerOrder.length === 0 ? null : <div><dt>Provider order</dt><dd>{run.providerOrder.map(providerName).join(', ')}</dd></div>}
        <div><dt>Profile</dt><dd>{run.permissionProfile}</dd></div>
        <div><dt>Usage threshold</dt><dd>{thresholdText(run, external)}</dd></div>
      </dl>
      {run.permissions === null ? null : (
        <details className="run-permissions">
          <summary>Permissions the run was started with</summary>
          <dl>{Object.entries(run.permissions).map(([name, value]) => (
            <div key={name}><dt>{name}</dt><dd>{permissionText(value)}</dd></div>
          ))}</dl>
        </details>
      )}
      <p role="status" className="run-step">
        {run.status === 'running' ? `${connection}. ${progress.provider}: ${progress.step}` : `Run ${RUN_STATUS[run.status].toLowerCase()}.`}
      </p>
      {run.failureReason === null ? null : <section aria-labelledby="failure-heading"><h2 id="failure-heading">Failure reason</h2><p className="pre-wrap">{run.failureReason}</p></section>}
      {run.warnings.length === 0 ? null : (
        <section aria-labelledby="warnings-heading">
          <h2 id="warnings-heading">Warnings</h2>
          <ul>{run.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
        </section>
      )}
      {run.status === 'running' ? null : (
        <section aria-labelledby="result-heading">
          <h2 id="result-heading">Result</h2>
          <h3>Final message</h3>
          <p className="pre-wrap">{run.finalMessage ?? 'The runtime did not record a final message.'}</p>
          <h3>Commits</h3>
          {run.commits.length === 0 ? <p>No commits recorded.</p> : <ul>{run.commits.map((commit, index) => <li key={`${index}:${commit}`}><code>{commit}</code></li>)}</ul>}
        </section>
      )}
      {run.status === 'running' ? null : children}
      <section aria-labelledby="events-heading">
        <h2 id="events-heading">Events</h2>
        {events.length === 0 ? <p>No events recorded yet.</p> : (
          <ol className="run-events" aria-label="Run events">
            {events.map((event) => (
              <li key={event.sequence} className={event.readable && event.type === 'provider.switched' ? 'run-switch' : undefined}>
                <time dateTime={event.eventTime}>{formatTime(event.eventTime)}</time>{' '}
                {event.readable && event.type === 'provider.switched' ? <strong>{eventDescription(event)}</strong> : <span>{eventDescription(event)}</span>}
                {!event.readable ? <details><summary>Show recorded event {event.sequence}</summary><pre>{JSON.stringify(event.payload, null, 2)}</pre></details> : null}
              </li>
            ))}
          </ol>
        )}
      </section>
    </>
  );
}
