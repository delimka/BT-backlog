import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { LoadError } from '../../../backlog/LoadError';
import { RunView } from '../../../runs/RunView';
import { getRun, storedEvents } from '../../../runs/runs-api';
import { listSettings, numberSetting } from '../../../settings/settings-api';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Run' };

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = await getRun(id);
  if (!run.ok) {
    if (run.status === 404) notFound();
    return <><h1>Run</h1><LoadError what="the run" message={run.message} /></>;
  }
  const [events, settings] = await Promise.all([storedEvents(id), listSettings()]);
  const retryMs = settings.ok ? numberSetting(settings.data.settings, 'streamRetryMs') : undefined;
  return (
    <>
      <p className="breadcrumb">
        {run.data.taskId !== null ? <Link href={`/tasks/${run.data.taskId}`}>Back to task</Link>
          : run.data.projectId !== null ? <Link href={`/projects/${run.data.projectId}`}>Back to project</Link>
          : <Link href="/">Projects</Link>}
      </p>
      <h1>Run {run.data.id}</h1>
      {!events.ok ? <LoadError what="the run events" message={events.message} />
        : retryMs === undefined ? <LoadError what="the live view settings" message={settings.ok ? 'The reconnect delay is missing.' : settings.message} />
        : <RunView key={`${run.data.id}:${run.data.status}:${events.data.at(-1)?.sequence ?? 0}`} initialRun={run.data} initialEvents={events.data} retryMs={retryMs} />}
    </>
  );
}
