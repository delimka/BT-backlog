'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import type { ApiResult } from '../api/backlog-api';
import { cancelHelperAction, startHelperAction } from '../app/actions';
import { HandoffDraftForm } from './HandoffDraftForm';
import type { HelperJob, HelperStatus } from './helper-api';

/** How each way a request can fail is shown; the API's message follows with the details. */
const FAILURES: Readonly<Record<NonNullable<HelperJob['error']>['code'], string>> = {
  unreachable: 'Ollama is not reachable.',
  model_missing: 'The model is not installed.',
  timeout: 'The local model took too long.',
  cancelled: 'Cancelled.',
  malformed: 'The local model\'s answer could not be used.',
  failed: 'The local model failed.',
};

const STATUS_PATH = '/helper';

interface HelperControlProps {
  kind: HelperJob['kind'];
  /** The run to summarize or the task whose handoff to draft. */
  targetId: string;
  /** The status read with the page; a message when it could not be read. */
  initial: HelperStatus | string;
  pollMs: number;
  startLabel: string;
  /** For a handoff draft: when the task's handoff was last saved; a draft older than that is not shown again. */
  handoffUpdatedAt?: string | null;
}

/**
 * Starts a local model request for this run or task, shows its progress with a cancel button, then the result: a
 * summary is stored by the API and shown after a refresh; a handoff draft is shown in a form to edit and save.
 * One request runs at a time in the whole app; while another one runs, starting is disabled.
 */
export function HelperControl({ kind, targetId, initial, pollMs, startLabel, handoffUpdatedAt = null }: HelperControlProps) {
  const router = useRouter();
  const [status, setStatus] = useState(initial);
  const [message, setMessage] = useState<string | null>(null);
  const [now, setNow] = useState(() => (typeof initial === 'string' ? 0 : Date.parse(initial.job?.startedAt ?? '') || 0));
  const [pending, startTransition] = useTransition();
  const job = typeof status === 'string' ? null : status.job;
  const running = job?.state === 'running';
  const mine = job !== null && job.kind === kind && job.targetId === targetId;
  const jobId = job?.id;

  useEffect(() => {
    if (!running) return;
    let stopped = false;
    const poll = async () => {
      setNow(Date.now());
      try {
        const response = await fetch(STATUS_PATH, { cache: 'no-store' });
        const result = (await response.json()) as ApiResult<HelperStatus>;
        if (stopped) return;
        if (!result.ok) { setMessage(result.message); return; }
        setStatus(result.data);
        const finished = result.data.job;
        if (finished !== null && finished.id === jobId && finished.state === 'done' && finished.kind === 'summary') router.refresh();
      } catch {
        if (!stopped) setMessage('The web app could not ask for the progress. Reload the page to see the result.');
      }
    };
    const timer = setInterval(() => void poll(), pollMs);
    return () => { stopped = true; clearInterval(timer); };
  }, [running, jobId, pollMs, router]);

  if (typeof status === 'string') {
    return <div className="load-error" role="alert"><p><strong>The local model helper&apos;s status could not be read.</strong> {status}</p></div>;
  }
  if (!status.enabled) {
    return <p className="hint">The local model helper is off. Turn it on in <Link href="/settings">Settings</Link>.</p>;
  }

  const start = () => startTransition(async () => {
    setMessage(null);
    const result = await startHelperAction(kind, targetId);
    if (!result.ok) { setMessage(result.message); return; }
    setNow(Date.now());
    setStatus({ ...status, job: result.job });
  });
  const cancel = (id: number) => startTransition(async () => {
    const result = await cancelHelperAction(id);
    if (!result.ok) setMessage(result.message);
  });
  const seconds = job === null ? 0 : Math.max(0, Math.round((now - Date.parse(job.startedAt)) / 1000));
  // A draft stays in the API until the next request; once the handoff was saved after it, it is not offered again.
  const draft = job !== null && mine && job.state === 'done' && job.draft !== null &&
    (handoffUpdatedAt === null || Date.parse(handoffUpdatedAt) < Date.parse(job.finishedAt ?? '')) ? { ...job, draft: job.draft } : null;

  return (
    <div className="helper">
      <div aria-live="polite">
        {mine && running ? (
          <p className="helper-progress">
            {status.model} is writing: {job.outputTokens} of at most {job.maxOutputTokens} tokens, <span suppressHydrationWarning>{seconds} s</span>.
            {job.outputTokens === 0 ? ' The model may still be loading.' : ''}
          </p>
        ) : null}
      </div>
      {mine && running ? <progress max={job.maxOutputTokens} value={job.outputTokens} aria-label={`Local model progress: ${job.outputTokens} of at most ${job.maxOutputTokens} tokens`} /> : null}
      {mine && job.state === 'failed' && job.error !== null ? (
        <div className={job.error.code === 'cancelled' ? 'notice' : 'load-error'} role="alert">
          <p><strong>{FAILURES[job.error.code]}</strong> {job.error.code === 'cancelled' ? 'Nothing was changed.' : job.error.message}</p>
        </div>
      ) : null}
      {mine && job.state === 'done' && job.cutAtLimit ? (
        <p className="hint">The answer reached the output limit and may end mid-sentence.</p>
      ) : null}
      {message === null ? null : <div className="load-error" role="alert"><p>{message}</p></div>}
      {!mine && running ? <p className="hint">The local model is busy with another request. Try again when it has finished.</p> : null}
      <div className="form-actions">
        {mine && running ? (
          <button type="button" className="button-quiet" onClick={() => cancel(job.id)} disabled={pending}>Cancel</button>
        ) : (
          <button type="button" className="button-primary" onClick={start} disabled={pending || running}>{startLabel}</button>
        )}
      </div>
      {draft === null ? null : <HandoffDraftForm key={draft.id} taskId={targetId} job={draft} />}
    </div>
  );
}
