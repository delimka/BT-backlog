import Link from 'next/link';
import type { Approval, ApprovalWithTask } from '../api/backlog-api';
import { STATUS_LABELS } from '../api/vocabulary';
import { decideApprovalAction } from '../app/actions';
import { DecisionForm } from '../forms/ApprovalForms';
import { formatTime } from './time';

/** Evidence as typed; lines that are web addresses become links. */
function Evidence({ text }: { text: string }) {
  const lines = text.split('\n').filter((line) => line.trim() !== '');
  return (
    <ul className="evidence">
      {lines.map((line, index) => {
        const trimmed = line.trim();
        return (
          <li key={index}>
            {/^https?:\/\/\S+$/.test(trimmed) ? (
              <a href={trimmed} rel="noreferrer">
                {trimmed}
              </a>
            ) : (
              trimmed
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * One approval request: the request, its evidence and either the decision form (pending) or the stored decision
 * (final; it cannot be decided again).
 */
export function ApprovalCard({ approval, headingLevel = 3 }: { approval: Approval | ApprovalWithTask; headingLevel?: 2 | 3 }) {
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  const withTask = 'taskTitle' in approval ? approval : undefined;
  return (
    <article className="approval" aria-labelledby={`approval-${approval.id}-title`} data-decision={approval.decision ?? 'pending'}>
      <Heading id={`approval-${approval.id}-title`} className="approval-title">
        {withTask === undefined ? (
          `Request ${approval.id}`
        ) : (
          <>
            <Link href={`/tasks/${withTask.taskId}`}>{withTask.taskTitle}</Link>{' '}
            <span className="muted">in {withTask.projectName}</span>
          </>
        )}
      </Heading>
      <p className="muted">
        Requested <time dateTime={approval.createdAt}>{formatTime(approval.createdAt)}</time>. Approval moves the task to{' '}
        {STATUS_LABELS[approval.statusOnApprove]}.
      </p>
      <p className="pre-wrap">{approval.request}</p>
      <h4 className="small-heading">Evidence</h4>
      {approval.evidence.trim() === '' ? <p className="muted">No evidence given.</p> : <Evidence text={approval.evidence} />}

      {approval.decision === null ? (
        <DecisionForm
          action={decideApprovalAction.bind(null, approval.id)}
          formId={`decide-${approval.id}`}
          statusOnApprove={approval.statusOnApprove}
          subject={withTask === undefined ? `request ${approval.id}` : withTask.taskTitle}
        />
      ) : (
        <div className="decision" data-decision={approval.decision}>
          <p>
            <strong>{approval.decision === 'approved' ? 'Approved' : 'Rejected'}</strong> by {approval.decidedBy ?? 'owner'}
            {approval.decidedAt === null ? null : (
              <>
                {' '}
                on <time dateTime={approval.decidedAt}>{formatTime(approval.decidedAt)}</time>
              </>
            )}
            {approval.statusAfterDecision === null ? null : <>; task set to {STATUS_LABELS[approval.statusAfterDecision]}</>}. This
            decision is final.
          </p>
          <p className="pre-wrap">
            <span className="muted">Comment: </span>
            {approval.comment}
          </p>
        </div>
      )}
    </article>
  );
}
