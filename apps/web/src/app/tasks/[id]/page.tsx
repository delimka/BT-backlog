import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { api, type Handoff } from '../../../api/backlog-api';
import { PRIORITY_LABELS, roleLabel } from '../../../api/vocabulary';
import { ApprovalCard } from '../../../backlog/ApprovalCard';
import { LoadError } from '../../../backlog/LoadError';
import { StatusBadge } from '../../../backlog/StatusBadge';
import { formatTime } from '../../../backlog/time';
import { ApprovalRequestForm } from '../../../forms/ApprovalForms';
import { TaskForm } from '../../../forms/TaskForm';
import { requestApprovalAction, updateTaskAction } from '../../actions';

export const dynamic = 'force-dynamic';

interface TaskPageProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: TaskPageProps): Promise<Metadata> {
  const task = await api.getTask((await params).id);
  return { title: task.ok ? task.data.title : 'Task' };
}

const HANDOFF_FIELDS: readonly [keyof Handoff, string][] = [
  ['done', 'Done'],
  ['inProgress', 'In progress'],
  ['nextSteps', 'Next steps'],
  ['howToVerify', 'How to verify'],
  ['openQuestions', 'Open questions and blockers'],
];

function HandoffView({ handoff }: { handoff: Handoff }) {
  return (
    <>
      <p className="muted">
        Last updated <time dateTime={handoff.updatedAt}>{formatTime(handoff.updatedAt)}</time> by {handoff.updatedBy}.
      </p>
      <dl className="handoff">
        {HANDOFF_FIELDS.map(([field, label]) => (
          <div key={field}>
            <dt>{label}</dt>
            <dd className="pre-wrap">{handoff[field] === '' ? <span className="muted">Nothing written.</span> : handoff[field]}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

export default async function TaskPage({ params }: TaskPageProps) {
  const { id } = await params;
  const task = await api.getTask(id);
  if (!task.ok) {
    if (task.status === 404) notFound();
    return (
      <>
        <h1>Task</h1>
        <LoadError what="the task" message={task.message} />
      </>
    );
  }
  const [project, handoff, approvals] = await Promise.all([
    api.getProject(task.data.projectId),
    api.getHandoff(id),
    api.listApprovals({ taskId: id }),
  ]);
  const { data } = task;
  const pending = approvals.ok ? approvals.data.find((approval) => approval.decision === null) : undefined;

  return (
    <>
      <p className="breadcrumb">
        <Link href="/">Projects</Link> /{' '}
        <Link href={`/projects/${data.projectId}`}>{project.ok ? project.data.name : `Project ${data.projectId}`}</Link>
      </p>
      <h1>{data.title}</h1>
      <dl className="task-meta task-meta-large">
        <div>
          <dt>Status</dt>
          <dd>
            <StatusBadge status={data.status} />
          </dd>
        </div>
        <div>
          <dt>Role</dt>
          <dd>{roleLabel(data.role)}</dd>
        </div>
        <div>
          <dt>Priority</dt>
          <dd>{PRIORITY_LABELS[data.priority]}</dd>
        </div>
        <div>
          <dt>Status changed</dt>
          <dd>
            <time dateTime={data.statusChangedAt}>{formatTime(data.statusChangedAt)}</time>
          </dd>
        </div>
        {data.sourceFile === null ? null : (
          <div>
            <dt>Imported from</dt>
            <dd>
              <code>{data.sourceFile}</code>
            </dd>
          </div>
        )}
      </dl>

      <section aria-labelledby="handoff-heading">
        <h2 id="handoff-heading">Handoff</h2>
        {!handoff.ok ? (
          <LoadError what="the handoff" message={handoff.message} />
        ) : handoff.data.handoff === null ? (
          <p className="empty">No handoff yet.</p>
        ) : (
          <HandoffView handoff={handoff.data.handoff} />
        )}
      </section>

      <section aria-labelledby="approvals-heading">
        <h2 id="approvals-heading">Approvals</h2>
        {!approvals.ok ? (
          <LoadError what="the approvals" message={approvals.message} />
        ) : (
          <>
            {approvals.data.length === 0 ? <p className="empty">No approval requests.</p> : null}
            {approvals.data.map((approval) => (
              <ApprovalCard key={approval.id} approval={approval} />
            ))}
            {pending === undefined ? (
              <details className="disclosure">
                <summary>Request an approval</summary>
                <ApprovalRequestForm action={requestApprovalAction.bind(null, id)} formId="request-approval" />
              </details>
            ) : (
              <p className="hint">Decide the pending request before requesting another one.</p>
            )}
          </>
        )}
      </section>

      <section aria-labelledby="edit-heading">
        <h2 id="edit-heading">Edit task</h2>
        <TaskForm
          action={updateTaskAction.bind(null, id)}
          formId="edit-task"
          initial={{
            title: data.title,
            description: data.description,
            acceptanceCriteria: data.acceptanceCriteria,
            role: data.role,
            priority: data.priority,
            status: data.status,
          }}
          submitLabel="Save task"
        />
      </section>
    </>
  );
}
