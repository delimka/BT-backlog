import Link from 'next/link';
import { formatTime } from '../backlog/time';
import { providerName, RUN_STATUS } from './run-display';
import type { Run } from './run-types';

/** Runs newest first. With `showTask`, each run names its task or says that it has none. */
export function RunList({ runs, showTask = false }: { runs: Run[]; showTask?: boolean }) {
  return (
    <ul className="run-list">
      {runs.map((run) => (
        <li key={run.id}>
          <Link href={`/runs/${run.id}`}>Run {run.id}</Link> — {RUN_STATUS[run.status]}, {providerName(run.provider)}
          {run.origin === 'external' ? <>, started outside the app (<code>{run.externalRunId}</code>)</> : null}
          {showTask ? (run.taskId === null ? ', not linked to a task' : <>, <Link href={`/tasks/${run.taskId}`}>task {run.taskId}</Link></>) : null}
          {' · '}<time dateTime={run.startedAt}>{formatTime(run.startedAt)}</time>
        </li>
      ))}
    </ul>
  );
}
