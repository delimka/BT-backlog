import type { Metadata } from 'next';
import { api } from '../../api/backlog-api';
import { ApprovalCard } from '../../backlog/ApprovalCard';
import { LoadError } from '../../backlog/LoadError';
import { WebConfigError, webSettings } from '../../config';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Approvals' };

/** How many decided requests to show; the error message while the web settings are invalid (QA of 012, L2). */
function recentDecisions(): number | string {
  try {
    return webSettings().recentDecisions;
  } catch (error) {
    if (error instanceof WebConfigError) return error.message;
    throw error;
  }
}

export default async function ApprovalsPage() {
  // Decided requests shown below the pending ones; older decisions stay on their task's page.
  const recent = recentDecisions();
  const [pending, decided] = await Promise.all([api.listApprovals({ pending: true }), api.listApprovals({ pending: false })]);
  return (
    <>
      <h1>Approvals</h1>
      <section aria-labelledby="pending-heading">
        <h2 id="pending-heading">Waiting for a decision{pending.ok ? ` (${pending.data.length})` : ''}</h2>
        {!pending.ok ? (
          <LoadError what="the pending approvals" message={pending.message} />
        ) : pending.data.length === 0 ? (
          <p className="empty">Nothing to decide.</p>
        ) : (
          pending.data.map((approval) => <ApprovalCard key={approval.id} approval={approval} />)
        )}
      </section>
      <section aria-labelledby="decided-heading">
        <h2 id="decided-heading">Recently decided</h2>
        {typeof recent === 'string' ? (
          <div className="load-error" role="alert"><p><strong>The web app&apos;s settings are invalid.</strong> {recent}</p></div>
        ) : !decided.ok ? (
          <LoadError what="the decided approvals" message={decided.message} />
        ) : decided.data.length === 0 ? (
          <p className="empty">No decisions yet.</p>
        ) : (
          decided.data.slice(0, recent).map((approval) => <ApprovalCard key={approval.id} approval={approval} />)
        )}
      </section>
    </>
  );
}
