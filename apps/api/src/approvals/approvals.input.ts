import {
  InputError,
  optionalId,
  optionalOneOf,
  optionalText,
  readFields,
  requiredOneOf,
  requiredText,
} from '../common/input';
import { APPROVAL_DECISIONS, TASK_STATUSES } from '../database/vocabulary';
import type { ApprovalFilter, DecisionInput } from './approvals.repository';

const READ_ONLY = {
  id: 'is assigned by the server',
  taskId: 'is taken from the path',
  decision: 'is set by POST /approvals/:id/decide',
  comment: 'is set by POST /approvals/:id/decide',
  decidedAt: 'is set by the server',
  decidedBy: 'is set by the server',
  statusAfterDecision: 'is set by the server',
  createdAt: 'is set by the server',
};

/** The task statuses an approval may lead to; `waiting_for_approval` would leave the task waiting for nothing. */
export const STATUSES_AFTER_DECISION = TASK_STATUSES.filter((status) => status !== 'waiting_for_approval');

export interface NewApprovalInput {
  request: string;
  evidence?: string;
  statusOnApprove?: (typeof STATUSES_AFTER_DECISION)[number];
}

/** Body of `POST /tasks/:id/approvals`. */
export function parseNewApproval(body: unknown): NewApprovalInput {
  const fields = readFields(body, 'body', ['request', 'evidence', 'statusOnApprove'], READ_ONLY);
  const input: NewApprovalInput = { request: requiredText(fields, 'request') };
  const evidence = optionalText(fields, 'evidence');
  const statusOnApprove = optionalOneOf(fields, 'statusOnApprove', STATUSES_AFTER_DECISION);
  if (evidence !== undefined) input.evidence = evidence;
  if (statusOnApprove !== undefined) input.statusOnApprove = statusOnApprove;
  return input;
}

/** Body of `POST /approvals/:id/decide`. A comment is required for both decisions. */
export function parseDecision(body: unknown): DecisionInput {
  const fields = readFields(body, 'body', ['decision', 'comment', 'status'], {
    decidedAt: 'is set by the server',
    decidedBy: 'is set by the server',
  });
  const decision = requiredOneOf(fields, 'decision', APPROVAL_DECISIONS);
  const comment = requiredText(fields, 'comment');
  const status = optionalOneOf(fields, 'status', STATUSES_AFTER_DECISION);
  if (status !== undefined && decision === 'approved') {
    throw new InputError('status', 'status can be picked only when rejecting; an approval uses the status the request names');
  }
  return status === undefined ? { decision, comment } : { decision, comment, status };
}

/** Query of `GET /approvals`: `?taskId=&pending=true|false`. */
export function parseApprovalFilter(query: unknown): ApprovalFilter {
  const fields = readFields(query, 'query', ['taskId', 'pending']);
  const filter: ApprovalFilter = {};
  const taskId = optionalId(fields, 'taskId');
  const pending = optionalOneOf(fields, 'pending', ['true', 'false'] as const);
  if (taskId !== undefined) filter.taskId = taskId;
  if (pending !== undefined) filter.pending = pending === 'true';
  return filter;
}
