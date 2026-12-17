import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { LoadError } from '../../../backlog/LoadError';
import { formatTime } from '../../../backlog/time';
import { HelperControl } from '../../../helper/HelperControl';
import { helperControlProps } from '../../../helper/helper-page';
import { RunView } from '../../../runs/RunView';
import type { Run } from '../../../runs/run-types';
import { getRun, storedEvents } from '../../../runs/runs-api';
import { listSettings, numberSetting } from '../../../settings/settings-api';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Run' };

/** The local model's summary of a finished run, and the control that writes it (again). */
async function RunSummary({ run }: { run: Run }) {
  const helper = await helperControlProps();
  return (
    <section aria-labelledby="summary-heading">
      <h2 id="summary-heading">Summary by the local model</h2>
      {run.summary === null ? <p>No summary yet.</p> : (
        <>
          <p className="pre-wrap">{run.summary}</p>
          <p className="hint">
            A draft written by {run.summaryModel} on <time dateTime={run.summaryAt ?? ''}>{formatTime(run.summaryAt ?? '')}</time>. It
            may be wrong: the result and events above are the record.
          </p>
        </>
      )}
      {'error' in helper
        ? <div className="load-error" role="alert"><p><strong>The web app&apos;s settings are invalid.</strong> {helper.error}</p></div>
        : <HelperControl kind="summary" targetId={run.id} initial={helper.initial} pollMs={helper.pollMs}
            startLabel={run.summary === null ? 'Summarize with the local model' : 'Summarize again'} />}
    </section>
  );
}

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
        : (
          <RunView key={`${run.data.id}:${run.data.status}:${events.data.at(-1)?.sequence ?? 0}`} initialRun={run.data} initialEvents={events.data} retryMs={retryMs}>
            {run.data.status === 'running' ? null : <RunSummary run={run.data} />}
          </RunView>
        )}
    </>
  );
}
